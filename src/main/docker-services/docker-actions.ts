import type {
  DockerActionRequest,
  DockerActionResult,
  DockerLogsRequest,
  DockerLogsResult
} from '../../shared/docker-services/docker-services-contract'
import { describeDockerDaemonError, execDocker, resolveDockerBinary } from './docker-cli'
import { authorizeComposeRequest, authorizeContainerId } from './docker-compose-authorization'

const ACTION_TIMEOUT_MS = 120_000
const LOGS_TIMEOUT_MS = 15_000

function buildComposeBaseArgs(configFiles: readonly string[], project: string): string[] {
  const args = ['compose']
  for (const file of configFiles) {
    args.push('-f', file)
  }
  args.push('-p', project)
  return args
}

function combineOutput(stdout: string, stderr: string, spawnError?: string): string {
  const parts = [stdout.trimEnd(), stderr.trimEnd(), spawnError?.trim()].filter(
    (part): part is string => Boolean(part && part.length > 0)
  )
  return parts.join('\n')
}

export async function runDockerAction(
  authorizedRoot: string,
  request: DockerActionRequest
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

  if (request.kind === 'compose') {
    const verified = await authorizeComposeRequest(
      docker,
      authorizedRoot,
      request.project,
      request.configFiles,
      request.workingDir
    )
    cwd = verified.workingDir
    const base = buildComposeBaseArgs(verified.configFiles, request.project)
    switch (request.action) {
      case 'up':
        args = [...base, 'up', '-d']
        break
      case 'restart':
        args = [...base, 'restart']
        break
      case 'stop':
        args = [...base, 'stop']
        break
      case 'down':
        args = [...base, 'down']
        break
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
  request: DockerLogsRequest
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

  if (request.kind === 'compose') {
    const verified = await authorizeComposeRequest(
      docker,
      authorizedRoot,
      request.project,
      request.configFiles,
      request.workingDir
    )
    cwd = verified.workingDir
    args = [
      ...buildComposeBaseArgs(verified.configFiles, request.project),
      'logs',
      '--no-color',
      '--tail',
      String(tail)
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
