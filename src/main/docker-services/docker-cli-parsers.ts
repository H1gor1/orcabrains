import { realpath } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import type {
  DockerComposeStack,
  DockerContainerInfo,
  DockerContainerState,
  DockerImageInfo
} from '../../shared/docker-services/docker-services-contract'
import type { DiscoveredComposeGroup } from './compose-discovery'

export type ComposeLsEntry = {
  name: string
  status: string
  configFiles: string[]
}

export const DOCKER_PS_JSON_FORMAT =
  '{"ID":{{json .ID}},"Names":{{json .Names}},"Image":{{json .Image}},"State":{{json .State}},"Status":{{json .Status}},"Ports":{{json .Ports}},"ComposeProject":{{json (.Label "com.docker.compose.project")}},"ComposeService":{{json (.Label "com.docker.compose.service")}},"ComposeConfigFiles":{{json (.Label "com.docker.compose.project.config_files")}},"ComposeWorkingDir":{{json (.Label "com.docker.compose.project.working_dir")}}}'

const STATE_BY_NAME: Record<string, DockerContainerState> = {
  running: 'running',
  exited: 'exited',
  paused: 'paused',
  restarting: 'restarting',
  created: 'created',
  dead: 'dead'
}

export function normalizeContainerState(rawState: string | undefined): DockerContainerState {
  const lower = (rawState ?? '').trim().toLowerCase()
  return Object.hasOwn(STATE_BY_NAME, lower) ? STATE_BY_NAME[lower] : 'unknown'
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function parseNdjsonRecords(stdout: string): Record<string, unknown>[] {
  const records: Record<string, unknown>[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed) {
      continue
    }
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (isJsonRecord(parsed)) {
        records.push(parsed)
      }
    } catch {
      // Ignore malformed lines from external CLI output.
    }
  }
  return records
}

export function splitComposeConfigFiles(raw: string | undefined): string[] {
  if (!raw) {
    return []
  }
  return raw
    .split(/,(?=\s*(?:\/|[A-Za-z]:[\\/]))/)
    .map((entry) => entry.trim())
    .filter(Boolean)
}

export function resolveContainerComposeConfigFiles(
  containers: readonly DockerContainerInfo[]
): string[] {
  for (const container of containers) {
    const parsed = splitComposeConfigFiles(container.composeConfigFiles)
    if (parsed.length > 0) {
      return parsed
    }
  }
  return []
}

export function parseDockerPsOutput(stdout: string): {
  containers: DockerContainerInfo[]
  workingDirByProject: Map<string, string>
} {
  const containers: DockerContainerInfo[] = []
  const workingDirByProject = new Map<string, string>()

  for (const row of parseNdjsonRecords(stdout)) {
    const id = asString(row.ID)
    if (!id) {
      continue
    }
    const composeProject = asString(row.ComposeProject) || undefined
    const composeService = asString(row.ComposeService) || undefined
    const composeConfigFiles = asString(row.ComposeConfigFiles) || undefined
    const workingDir = asString(row.ComposeWorkingDir) || undefined

    if (composeProject && workingDir && !workingDirByProject.has(composeProject)) {
      workingDirByProject.set(composeProject, workingDir)
    }

    containers.push({
      id,
      shortId: id.slice(0, 12),
      name: asString(row.Names) || id.slice(0, 12),
      image: asString(row.Image),
      state: normalizeContainerState(asString(row.State)),
      status: asString(row.Status),
      ports: asString(row.Ports),
      composeProject,
      composeService,
      composeConfigFiles
    })
  }

  return { containers, workingDirByProject }
}

export function parseComposeLsOutput(stdout: string): ComposeLsEntry[] {
  const trimmed = stdout.trim()
  if (!trimmed) {
    return []
  }
  const rows: Record<string, unknown>[] = []
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (isJsonRecord(item)) {
            rows.push(item)
          }
        }
      }
    } catch {
      return []
    }
  } else {
    rows.push(...parseNdjsonRecords(trimmed))
  }

  return rows
    .map((row) => ({
      name: asString(row.Name),
      status: asString(row.Status),
      configFiles: splitComposeConfigFiles(asString(row.ConfigFiles))
    }))
    .filter((entry) => entry.name.length > 0)
}

export function parseDockerImagesOutput(stdout: string): DockerImageInfo[] {
  const images: DockerImageInfo[] = []
  for (const row of parseNdjsonRecords(stdout)) {
    const id = asString(row.ID)
    if (!id) {
      continue
    }
    images.push({
      id,
      repository: asString(row.Repository) || '<none>',
      tag: asString(row.Tag) || '<none>',
      size: asString(row.Size),
      createdSince: asString(row.CreatedSince)
    })
  }
  return images
}

async function canonicalizePaths(paths: readonly string[]): Promise<string[]> {
  return Promise.all(
    paths.map(async (filePath) => {
      try {
        return resolve(await realpath(filePath))
      } catch {
        return resolve(filePath)
      }
    })
  )
}

export async function mergeComposeStacks(
  discovered: DiscoveredComposeGroup[],
  liveEntries: ComposeLsEntry[],
  containers: DockerContainerInfo[],
  workingDirByProject: Map<string, string>
): Promise<DockerComposeStack[]> {
  const containersByProject = new Map<string, DockerContainerInfo[]>()
  for (const container of containers) {
    if (!container.composeProject) {
      continue
    }
    const list = containersByProject.get(container.composeProject)
    if (list) {
      list.push(container)
    } else {
      containersByProject.set(container.composeProject, [container])
    }
  }

  const liveCanonicalFiles = new Map<string, string[]>()
  for (const entry of liveEntries) {
    const containerFiles = resolveContainerComposeConfigFiles(
      containersByProject.get(entry.name) ?? []
    )
    const rawFiles = containerFiles.length > 0 ? containerFiles : entry.configFiles
    liveCanonicalFiles.set(entry.name, await canonicalizePaths(rawFiles))
  }

  const matchedLiveProjects = new Set<string>()
  const stacks: DockerComposeStack[] = []

  for (const group of discovered) {
    const groupFileSet = new Set(group.configFiles.map((file) => resolve(file)))
    const liveMatch = liveEntries.find((entry) => {
      if (matchedLiveProjects.has(entry.name)) {
        return false
      }
      const canonicalFiles = liveCanonicalFiles.get(entry.name) ?? []
      if (canonicalFiles.some((file) => groupFileSet.has(file))) {
        return true
      }
      return (
        entry.name === group.project && workingDirByProject.get(entry.name) === group.workingDir
      )
    })

    const project = liveMatch?.name ?? group.project
    if (liveMatch) {
      matchedLiveProjects.add(liveMatch.name)
    }
    const stackContainers = containersByProject.get(project) ?? []
    const containerConfigFiles = resolveContainerComposeConfigFiles(stackContainers)
    const configFiles =
      containerConfigFiles.length > 0
        ? containerConfigFiles
        : liveMatch?.configFiles.length
          ? liveMatch.configFiles
          : group.configFiles
    const workingDir = workingDirByProject.get(project) ?? group.workingDir
    const runningCount = stackContainers.filter((c) => c.state === 'running').length

    stacks.push({
      project,
      name: project,
      configFiles,
      workingDir,
      source: liveMatch || stackContainers.length > 0 ? 'both' : 'workspace',
      runningCount,
      totalCount: stackContainers.length,
      containers: stackContainers
    })
  }

  for (const entry of liveEntries) {
    if (matchedLiveProjects.has(entry.name)) {
      continue
    }
    matchedLiveProjects.add(entry.name)
    const stackContainers = containersByProject.get(entry.name) ?? []
    const containerConfigFiles = resolveContainerComposeConfigFiles(stackContainers)
    const configFiles = containerConfigFiles.length > 0 ? containerConfigFiles : entry.configFiles
    const runningCount = stackContainers.filter((c) => c.state === 'running').length
    const workingDir =
      workingDirByProject.get(entry.name) ?? (configFiles[0] ? dirname(configFiles[0]) : undefined)

    stacks.push({
      project: entry.name,
      name: entry.name,
      configFiles,
      workingDir,
      source: 'running',
      runningCount,
      totalCount: stackContainers.length,
      containers: stackContainers
    })
  }

  for (const [project, stackContainers] of containersByProject) {
    if (stacks.some((stack) => stack.project === project)) {
      continue
    }
    const configFiles = resolveContainerComposeConfigFiles(stackContainers)
    const workingDir =
      workingDirByProject.get(project) ?? (configFiles[0] ? dirname(configFiles[0]) : undefined)
    stacks.push({
      project,
      name: project,
      configFiles,
      workingDir,
      source: 'running',
      runningCount: stackContainers.filter((c) => c.state === 'running').length,
      totalCount: stackContainers.length,
      containers: stackContainers
    })
  }

  const sourcePriority = { both: 0, workspace: 1, running: 2 } as const
  stacks.sort((a, b) => {
    const priorityDiff = sourcePriority[a.source] - sourcePriority[b.source]
    if (priorityDiff !== 0) {
      return priorityDiff
    }
    const activeDiff = Number(b.runningCount > 0) - Number(a.runningCount > 0)
    if (activeDiff !== 0) {
      return activeDiff
    }
    return a.name.localeCompare(b.name)
  })

  return stacks
}
