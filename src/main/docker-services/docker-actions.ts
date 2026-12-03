import { resolve } from 'node:path'
import { PrioritySemaphore } from '../../shared/concurrency/priority-semaphore'
import type {
  DockerActionRequest,
  DockerActionResult,
  DockerLogsRequest,
  DockerLogsResult
} from '../../shared/docker-services/docker-services-contract'
import { describeDockerDaemonError, execDocker, resolveDockerBinary } from './docker-cli'
import {
  authorizeComposeRequest,
  authorizeContainerId,
  CONTAINER_ID_PATTERN
} from './docker-compose-authorization'
import { resolveAvailableComposeFiles, type DockerWorkspaceRoots } from './docker-compose-manifests'
import { DOCKER_PS_JSON_FORMAT, parseDockerPsOutput } from './docker-cli-parsers'

const ACTION_TIMEOUT_MS = 120_000
const LOGS_TIMEOUT_MS = 15_000
const logsIo = new PrioritySemaphore(8)
type ComposeRequest = Exclude<DockerActionRequest | DockerLogsRequest, { kind: 'container' }>

async function resolveComposeTarget(
  docker: string,
  root: string,
  request: ComposeRequest,
  loadRoots?: DockerWorkspaceRoots
) {
  const paths = request.configFiles.map((file) => resolve(root, file))
  if (!(await resolveAvailableComposeFiles(paths))) {
    return null
  }
  return authorizeComposeRequest(
    docker,
    root,
    request.project,
    request.configFiles,
    request.workingDir,
    loadRoots
  )
}

async function findLiveComposeContainers(docker: string, request: ComposeRequest) {
  const service = request.kind === 'compose-service' ? request.service : undefined
  const inventory = await execDocker(
    docker,
    [
      'ps',
      '-a',
      '--no-trunc',
      '--format',
      DOCKER_PS_JSON_FORMAT,
      '--filter',
      `label=com.docker.compose.project=${request.project}`,
      ...(service !== undefined ? ['--filter', `label=com.docker.compose.service=${service}`] : [])
    ],
    { timeoutMs: 10_000 }
  )
  if (!inventory.ok) {
    throw new Error(describeDockerDaemonError(inventory))
  }
  const { containers } = parseDockerPsOutput(inventory.stdout)
  const scoped = containers.filter(
    (container) =>
      container.composeProject === request.project &&
      (service === undefined || container.composeService === service) &&
      CONTAINER_ID_PATTERN.test(container.id)
  )
  if (scoped.length === 0) {
    throw new Error('No containers match this Compose project or service.')
  }
  return scoped
}

function buildComposeBaseArgs(configFiles: readonly string[], project: string): string[] {
  const args = ['compose']
  for (const file of configFiles) {
    args.push('-f', file)
  }
  args.push('-p', project)
  return args
}

function buildComposeServiceArgs(
  request: Extract<DockerActionRequest, { kind: 'compose-service' }>
): string[] {
  const target = ['--', request.service]
  switch (request.action) {
    case 'up':
      return ['up', '-d', '--no-deps', '--no-recreate', ...target]
    case 'scale':
      return [
        'up',
        '-d',
        '--no-deps',
        '--no-recreate',
        `--scale=${request.service}=${request.replicas}`,
        ...target
      ]
    case 'remove':
      return ['rm', '--stop', '--force', ...target]
    default:
      return [request.action, ...target]
  }
}

function combineOutput(stdout: string, stderr: string, spawnError?: string): string {
  const parts = [stdout.trimEnd(), stderr.trimEnd(), spawnError?.trim()].filter(
    (part): part is string => Boolean(part && part.length > 0)
  )
  return parts.join('\n')
}

export async function runDockerAction(
  authorizedRoot: string,
  request: DockerActionRequest,
  loadRoots?: DockerWorkspaceRoots
): Promise<DockerActionResult> {
  const docker = await resolveDockerBinary()
  if (!docker) {
    return {
      ok: false,
      command: 'docker',
      output: '',
      exitCode: null,
      error: 'Docker CLI was not found on this machine.'
    }
  }

  let args: string[]
  let cwd: string | undefined

  if (request.kind !== 'container') {
    const verified = await resolveComposeTarget(docker, authorizedRoot, request, loadRoots)
    if (!verified) {
      if (request.action === 'up' || request.action === 'down' || request.action === 'scale') {
        throw new Error(
          'The Compose files are unavailable. Restore the manifest to use this action.'
        )
      }
      const containers = await findLiveComposeContainers(docker, request)
      args = [
        ...(request.action === 'remove' ? ['rm', '--force'] : [request.action]),
        ...containers.map((container) => container.id)
      ]
    } else {
      cwd = verified.workingDir
      const base = buildComposeBaseArgs(verified.configFiles, request.project)
      args = [
        ...base,
        ...(request.kind === 'compose-service'
          ? buildComposeServiceArgs(request)
          : request.action === 'up'
            ? ['up', '-d']
            : [request.action])
      ]
    }
  } else {
    const verifiedContainerId = await authorizeContainerId(docker, request.containerId)
    switch (request.action) {
      case 'start':
        args = ['start', verifiedContainerId]
        break
      case 'stop':
        args = ['stop', verifiedContainerId]
        break
      case 'restart':
        args = ['restart', verifiedContainerId]
        break
      case 'remove':
        args = ['rm', '-f', verifiedContainerId]
        break
    }
  }

  const outcome = await execDocker(docker, args, { cwd, timeoutMs: ACTION_TIMEOUT_MS })
  const output = combineOutput(outcome.stdout, outcome.stderr, outcome.spawnError)
  return {
    ok: outcome.ok,
    command: outcome.command,
    output,
    exitCode: outcome.code,
    ...(outcome.ok ? {} : { error: describeDockerDaemonError(outcome) })
  }
}

export async function readDockerLogs(
  authorizedRoot: string,
  request: DockerLogsRequest,
  loadRoots?: DockerWorkspaceRoots
): Promise<DockerLogsResult> {
  const docker = await resolveDockerBinary()
  if (!docker) {
    return {
      ok: false,
      command: 'docker',
      output: '',
      error: 'Docker CLI was not found on this machine.'
    }
  }

  const rawTail = request.tail ?? 250
  const tail = Number.isFinite(rawTail) ? Math.max(1, Math.min(1000, Math.trunc(rawTail))) : 250

  let args: string[]
  let cwd: string | undefined

  if (request.kind !== 'container') {
    const verified = await resolveComposeTarget(docker, authorizedRoot, request, loadRoots)
    if (!verified) {
      const containers = await findLiveComposeContainers(docker, request)
      const results = await Promise.all(
        containers.map(async (container) => {
          const release = await logsIo.acquire(0)
          try {
            const logs = await execDocker(docker, ['logs', '--tail', String(tail), container.id], {
              timeoutMs: LOGS_TIMEOUT_MS,
              maxOutputBytes: Math.max(1, Math.floor((4 * 1024 * 1024) / containers.length))
            })
            return {
              ...logs,
              output: combineOutput(logs.stdout, logs.stderr, logs.spawnError)
                .split('\n')
                .map((line) => line && `${container.name} | ${line}`)
                .join('\n')
            }
          } finally {
            release()
          }
        })
      )
      return {
        ok: results.some((result) => result.ok),
        command: results.map((result) => result.command).join('\n'),
        output: results
          .map((result) => result.output)
          .filter(Boolean)
          .join('\n')
      }
    }
    cwd = verified.workingDir
    args = [
      ...buildComposeBaseArgs(verified.configFiles, request.project),
      'logs',
      '--no-color',
      '--tail',
      String(tail),
      ...(request.kind === 'compose-service' ? ['--', request.service] : [])
    ]
  } else {
    const verifiedContainerId = await authorizeContainerId(docker, request.containerId)
    args = ['logs', '--tail', String(tail), verifiedContainerId]
  }

  const outcome = await execDocker(docker, args, { cwd, timeoutMs: LOGS_TIMEOUT_MS })
  const output = combineOutput(outcome.stdout, outcome.stderr, outcome.spawnError)
  return {
    ok: outcome.ok,
    command: outcome.command,
    output,
    ...(outcome.ok ? {} : { error: describeDockerDaemonError(outcome) })
  }
}
