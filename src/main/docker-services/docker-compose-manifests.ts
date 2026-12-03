import { realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute } from 'node:path'
import { isMap, isScalar, LineCounter, parseDocument } from 'yaml'
import { PrioritySemaphore } from '../../shared/concurrency/priority-semaphore'
import {
  COMPOSE_SERVICE_NAME_PATTERN,
  type DockerComposeStack
} from '../../shared/docker-services/docker-services-contract'
import {
  openLocalRegularFile,
  readLocalFileBounded
} from '../filesystem/local-file-io/local-regular-file-read'
import {
  discoverWorkspaceComposeFiles,
  groupDiscoveredComposeStacks,
  type DiscoveredComposeGroup
} from './compose-discovery'
import { splitComposeConfigFiles } from './docker-cli-parsers'

type ServiceSource = { filePath: string; line: number }
const MAX_MANIFEST_BYTES = 512 * 1024
const manifestIo = new PrioritySemaphore(8)

export type DockerWorkspaceRoots = () => Promise<readonly string[]>

export async function resolveAvailableComposeFiles(
  files: readonly string[],
  workingDir?: string
): Promise<{ configFiles: string[]; workingDir: string } | null> {
  if (files.length === 0 || files.some((file) => !isAbsolute(file))) {
    return null
  }
  try {
    const configFiles = await Promise.all(
      files.map(async (file) => {
        const canonical = await realpath(file)
        if (!(await stat(canonical)).isFile()) {
          throw new Error('Invalid Compose manifest path.')
        }
        return canonical
      })
    )
    const dir =
      workingDir &&
      isAbsolute(workingDir) &&
      (await stat(workingDir).catch(() => null))?.isDirectory()
        ? await realpath(workingDir)
        : dirname(configFiles[0])
    return { configFiles, workingDir: dir }
  } catch {
    return null
  }
}

async function readManifest(filePath: string) {
  const release = await manifestIo.acquire(0)
  try {
    const { handle, stats } = await openLocalRegularFile(filePath)
    try {
      if (stats.size > MAX_MANIFEST_BYTES) {
        return null
      }
      const text = (await readLocalFileBounded(handle, MAX_MANIFEST_BYTES, stats.size)).toString(
        'utf8'
      )
      const lineCounter = new LineCounter()
      const document = parseDocument(text, { lineCounter })
      const services = document.get('services', true)
      if (document.errors.length || !isMap(services)) {
        return null
      }
      const sources = new Map<string, ServiceSource>()
      for (const { key } of services.items) {
        if (
          isScalar(key) &&
          typeof key.value === 'string' &&
          COMPOSE_SERVICE_NAME_PATTERN.test(key.value)
        ) {
          sources.set(key.value, {
            filePath,
            line: key.range ? lineCounter.linePos(key.range[0]).line : 1
          })
        }
      }
      const name = document.get('name')
      return { name: typeof name === 'string' ? name : undefined, sources }
    } finally {
      await handle.close()
    }
  } catch {
    return null
  } finally {
    release()
  }
}

function observedServices(stack: DockerComposeStack): string[] {
  return [
    ...new Set(
      stack.containers.flatMap(({ composeService }) => (composeService ? [composeService] : []))
    )
  ]
}

function sameManifestNames(left: readonly string[], right: readonly string[]): boolean {
  return (
    left.length === right.length &&
    left.every((file, index) => basename(file) === basename(right[index]))
  )
}

export async function enrichDockerComposeStacks(
  stacks: readonly DockerComposeStack[],
  workspaceRoot: string,
  workspaceGroups: readonly DiscoveredComposeGroup[],
  loadRoots?: DockerWorkspaceRoots
): Promise<DockerComposeStack[]> {
  const manifests = new Map<string, ReturnType<typeof readManifest>>()
  const read = (file: string) => {
    let pending = manifests.get(file)
    if (!pending) {
      pending = readManifest(file)
      manifests.set(file, pending)
    }
    return pending
  }
  let otherGroups: Promise<DiscoveredComposeGroup[]> | undefined
  const getOtherGroups = () =>
    (otherGroups ??= (loadRoots?.() ?? Promise.resolve([])).then(async (roots) =>
      (
        await Promise.all(
          roots
            .filter((root) => root !== workspaceRoot)
            .map(async (root) => {
              const release = await manifestIo.acquire(0)
              try {
                return groupDiscoveredComposeStacks(root, await discoverWorkspaceComposeFiles(root))
              } catch {
                return []
              } finally {
                release()
              }
            })
        )
      ).flat()
    ))

  return Promise.all(
    stacks.map(async (stack) => {
      let manifest = await resolveAvailableComposeFiles(stack.configFiles, stack.workingDir)
      const observed = observedServices(stack)
      if (!manifest && stack.source !== 'workspace') {
        const liveFiles = new Map(
          stack.containers.map((container) => {
            const files = splitComposeConfigFiles(container.composeConfigFiles)
            return [JSON.stringify(files), files]
          })
        )
        const available = (
          await Promise.all(
            [...liveFiles.values()].map((files) => resolveAvailableComposeFiles(files))
          )
        ).filter((source) => source !== null)
        if (available.length === 1) {
          manifest = available[0]
        }
      }
      if (!manifest && stack.source !== 'workspace' && observed.length > 0) {
        const candidates = [...workspaceGroups, ...(await getOtherGroups())].filter((group) =>
          sameManifestNames(group.configFiles, stack.configFiles)
        )
        const matches = await Promise.all(
          candidates.map(async (group) => {
            const metadata = await Promise.all(group.configFiles.map(read))
            const services = new Set(metadata.flatMap((file) => [...(file?.sources.keys() ?? [])]))
            return {
              group,
              exactName:
                group.project === stack.project ||
                metadata.some((file) => file?.name === stack.project),
              relatedProject:
                stack.project.startsWith(`${group.project}-`) ||
                group.project.startsWith(`${stack.project}-`) ||
                group.project.replace(/-development$/, '-dev') === stack.project,
              matchesServices: observed.every((service) => services.has(service))
            }
          })
        )
        const viable = matches.filter(
          (candidate) =>
            candidate.matchesServices && (candidate.exactName || candidate.relatedProject)
        )
        const exact = viable.filter((candidate) => candidate.exactName)
        const unique = new Map(
          (exact.length > 0 ? exact : viable).map(({ group }) => [
            JSON.stringify(group.configFiles),
            group
          ])
        )
        if (unique.size === 1) {
          const match = unique.values().next().value
          if (match) {
            manifest = await resolveAvailableComposeFiles(match.configFiles, match.workingDir)
          }
        }
      }
      if (!manifest) {
        return { ...stack, manifestUnavailable: true, services: observed }
      }
      const sources = await Promise.all(manifest.configFiles.map(read))
      const serviceSources = Object.fromEntries(
        sources.flatMap((entry) => [...(entry?.sources ?? [])])
      )
      return {
        ...stack,
        ...manifest,
        services: [...new Set([...Object.keys(serviceSources), ...observed])].sort(),
        serviceSources
      }
    })
  )
}
