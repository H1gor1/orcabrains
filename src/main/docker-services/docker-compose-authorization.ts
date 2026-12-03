import { realpath, stat } from 'node:fs/promises'
import { dirname, isAbsolute, resolve } from 'node:path'
import { isDescendantOrEqualExact } from '../filesystem/local-file-io/filesystem-path-containment'
import { describeDockerDaemonError, execDocker } from './docker-cli'
import { resolveAvailableComposeFiles, type DockerWorkspaceRoots } from './docker-compose-manifests'
import {
  DOCKER_PS_JSON_FORMAT,
  parseComposeLsOutput,
  parseDockerPsOutput,
  splitComposeConfigFiles
} from './docker-cli-parsers'

export const CONTAINER_ID_PATTERN = /^[a-f0-9]{12,64}$/i
export const COMPOSE_PROJECT_PATTERN = /^[a-z0-9][a-z0-9_-]{0,127}$/

async function resolveExistingCanonicalPath(targetPath: string): Promise<string | null> {
  try {
    return resolve(await realpath(targetPath))
  } catch {
    return null
  }
}

async function normalizeFileList(files: readonly string[]): Promise<string[]> {
  return Promise.all(
    files.map(async (filePath) => {
      const resolved = resolve(filePath)
      return (await resolveExistingCanonicalPath(resolved)) ?? resolved
    })
  )
}

async function authorizeWorkspaceComposePaths(
  authorizedRoot: string,
  configFiles: readonly string[],
  workingDir?: string
): Promise<{ configFiles: string[]; workingDir: string } | null> {
  const resolvedFiles: string[] = []
  for (const file of configFiles) {
    const candidate = resolve(authorizedRoot, file)
    if (!isDescendantOrEqualExact(candidate, authorizedRoot)) {
      return null
    }
    const canonical = await resolveExistingCanonicalPath(candidate)
    if (!canonical || !isDescendantOrEqualExact(canonical, authorizedRoot)) {
      return null
    }
    const info = await stat(canonical).catch(() => null)
    if (!info?.isFile()) {
      return null
    }
    resolvedFiles.push(canonical)
  }

  const fallbackDir = dirname(resolvedFiles[0])
  const dirCandidate = workingDir ? resolve(authorizedRoot, workingDir) : fallbackDir
  if (!isDescendantOrEqualExact(dirCandidate, authorizedRoot)) {
    return null
  }
  const canonicalDir = await resolveExistingCanonicalPath(dirCandidate)
  if (!canonicalDir || !isDescendantOrEqualExact(canonicalDir, authorizedRoot)) {
    return null
  }
  const dirInfo = await stat(canonicalDir).catch(() => null)
  if (!dirInfo?.isDirectory()) {
    return null
  }

  return { configFiles: resolvedFiles, workingDir: canonicalDir }
}

async function authorizeLiveComposePaths(
  docker: string,
  project: string,
  configFiles: readonly string[],
  workingDir?: string
): Promise<{ configFiles: string[]; workingDir?: string } | null> {
  const [composeLsResult, psResult] = await Promise.all([
    execDocker(docker, ['compose', 'ls', '-a', '--format', 'json'], { timeoutMs: 10_000 }),
    execDocker(docker, ['ps', '-a', '--no-trunc', '--format', DOCKER_PS_JSON_FORMAT], {
      timeoutMs: 10_000
    })
  ])

  const psParsed = psResult.ok ? parseDockerPsOutput(psResult.stdout) : null
  const projectContainers =
    psParsed?.containers.filter((container) => container.composeProject === project) ?? []
  const liveEntry = composeLsResult.ok
    ? parseComposeLsOutput(composeLsResult.stdout).find((entry) => entry.name === project)
    : undefined

  const fileLists = new Map(
    [
      ...projectContainers.map((container) =>
        splitComposeConfigFiles(container.composeConfigFiles)
      ),
      liveEntry?.configFiles ?? []
    ]
      .filter((files) => files.length > 0)
      .map((files) => [JSON.stringify(files), files])
  )
  if (fileLists.size === 0) {
    return null
  }

  const [liveNormalizedFiles, requestNormalizedFiles] = await Promise.all([
    Promise.all([...fileLists.values()].map(normalizeFileList)),
    normalizeFileList(configFiles)
  ])
  if (
    !liveNormalizedFiles.some(
      (files) =>
        files.length === requestNormalizedFiles.length &&
        files.every((file, index) => file === requestNormalizedFiles[index])
    )
  ) {
    return null
  }

  const liveWorkingDir = psParsed?.workingDirByProject.get(project)
  const expectedDirs = new Set<string>()
  if (liveWorkingDir) {
    expectedDirs.add(resolve(liveWorkingDir))
    const canonicalLiveDir = await resolveExistingCanonicalPath(liveWorkingDir)
    if (canonicalLiveDir) {
      expectedDirs.add(canonicalLiveDir)
    }
  }
  if (requestNormalizedFiles[0]) {
    expectedDirs.add(dirname(requestNormalizedFiles[0]))
  }

  let verifiedDir: string | undefined
  if (workingDir) {
    const resolvedDir = resolve(workingDir)
    const canonicalDir = (await resolveExistingCanonicalPath(resolvedDir)) ?? resolvedDir
    if (!expectedDirs.has(resolvedDir) && !expectedDirs.has(canonicalDir)) {
      return null
    }
    verifiedDir = canonicalDir
  } else {
    verifiedDir =
      liveWorkingDir ?? (requestNormalizedFiles[0] ? dirname(requestNormalizedFiles[0]) : undefined)
  }

  return resolveAvailableComposeFiles(requestNormalizedFiles, verifiedDir)
}

export async function authorizeComposeRequest(
  docker: string,
  authorizedRoot: string,
  project: string,
  configFiles: readonly string[],
  workingDir?: string,
  loadRoots?: DockerWorkspaceRoots
): Promise<{ configFiles: string[]; workingDir?: string }> {
  if (!COMPOSE_PROJECT_PATTERN.test(project)) {
    throw new Error('Invalid Docker Compose project name.')
  }
  if (configFiles.length === 0 || configFiles.length > 16) {
    throw new Error('Select at least one Docker Compose configuration file.')
  }

  const workspaceAuthorized = await authorizeWorkspaceComposePaths(
    authorizedRoot,
    configFiles,
    workingDir
  )
  if (workspaceAuthorized) {
    return workspaceAuthorized
  }

  const liveAuthorized = await authorizeLiveComposePaths(docker, project, configFiles, workingDir)
  if (liveAuthorized) {
    return liveAuthorized
  }

  if (loadRoots && configFiles.every((file) => isAbsolute(file))) {
    const roots = await loadRoots()
    const otherRoot = roots.find(
      (root) =>
        root !== authorizedRoot &&
        configFiles.every((file) => isDescendantOrEqualExact(file, root)) &&
        (!workingDir || isDescendantOrEqualExact(workingDir, root))
    )
    if (otherRoot) {
      const registered = await authorizeWorkspaceComposePaths(otherRoot, configFiles, workingDir)
      if (registered) {
        return registered
      }
    }
  }

  throw new Error(
    'Docker Compose configuration files must belong to the active workspace or an exact live Compose stack.'
  )
}

export async function authorizeContainerId(docker: string, containerId: string): Promise<string> {
  if (!CONTAINER_ID_PATTERN.test(containerId)) {
    throw new Error('Invalid Docker container identifier.')
  }
  const psResult = await execDocker(
    docker,
    ['ps', '-a', '--no-trunc', '--format', DOCKER_PS_JSON_FORMAT],
    {
      timeoutMs: 10_000
    }
  )
  if (!psResult.ok) {
    throw new Error(describeDockerDaemonError(psResult))
  }
  const normalized = containerId.toLowerCase()
  const { containers } = parseDockerPsOutput(psResult.stdout)
  const matched = containers.find(
    (container) =>
      container.id.toLowerCase() === normalized || container.shortId.toLowerCase() === normalized
  )
  if (!matched) {
    throw new Error('Docker container was not found in local Docker containers.')
  }
  return matched.id
}
