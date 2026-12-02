import type { DockerServicesSnapshot } from '../../shared/docker-services/docker-services-contract'
import { discoverWorkspaceComposeFiles, groupDiscoveredComposeStacks } from './compose-discovery'
import { describeDockerDaemonError, execDocker, resolveDockerBinary } from './docker-cli'
import {
  DOCKER_PS_JSON_FORMAT,
  mergeComposeStacks,
  parseComposeLsOutput,
  parseDockerImagesOutput,
  parseDockerPsOutput
} from './docker-cli-parsers'

function parseDockerVersion(stdout: string): string | undefined {
  const match = stdout.match(/Docker version\s+([^\s,]+)/i)
  return match?.[1] ?? (stdout.trim() || undefined)
}

export async function inspectDockerServices(
  workspaceRoot: string
): Promise<DockerServicesSnapshot> {
  const discoveredFiles = await discoverWorkspaceComposeFiles(workspaceRoot).catch(() => [])
  const discoveredGroups = groupDiscoveredComposeStacks(workspaceRoot, discoveredFiles)
  const workspaceStacks = await mergeComposeStacks(discoveredGroups, [], [], new Map())

  const docker = await resolveDockerBinary()
  if (!docker) {
    return {
      available: false,
      error: 'Docker CLI was not found on this machine. Install Docker Desktop or Docker Engine.',
      composeStacks: workspaceStacks,
      standaloneContainers: [],
      allContainers: [],
      images: []
    }
  }

  const [versionResult, composeVersionResult, psResult, composeLsResult, imagesResult] =
    await Promise.all([
      execDocker(docker, ['--version'], { timeoutMs: 5_000 }),
      execDocker(docker, ['compose', 'version', '--short'], { timeoutMs: 5_000 }),
      execDocker(docker, ['ps', '-a', '--no-trunc', '--format', DOCKER_PS_JSON_FORMAT], {
        timeoutMs: 10_000
      }),
      execDocker(docker, ['compose', 'ls', '-a', '--format', 'json'], { timeoutMs: 10_000 }),
      execDocker(docker, ['images', '--format', '{{json .}}'], { timeoutMs: 10_000 })
    ])

  const dockerVersion = versionResult.ok ? parseDockerVersion(versionResult.stdout) : undefined
  const composeVersion = composeVersionResult.ok
    ? composeVersionResult.stdout.trim() || undefined
    : undefined

  if (!psResult.ok) {
    return {
      available: false,
      dockerVersion,
      composeVersion,
      error: describeDockerDaemonError(psResult),
      composeStacks: workspaceStacks,
      standaloneContainers: [],
      allContainers: [],
      images: []
    }
  }

  const { containers: allContainers, workingDirByProject } = parseDockerPsOutput(psResult.stdout)
  const liveEntries = composeLsResult.ok ? parseComposeLsOutput(composeLsResult.stdout) : []
  const images = imagesResult.ok ? parseDockerImagesOutput(imagesResult.stdout) : []
  const composeStacks = await mergeComposeStacks(
    discoveredGroups,
    liveEntries,
    allContainers,
    workingDirByProject
  )
  const standaloneContainers = allContainers.filter((container) => !container.composeProject)

  return {
    available: true,
    dockerVersion,
    composeVersion,
    composeStacks,
    standaloneContainers,
    allContainers,
    images
  }
}
