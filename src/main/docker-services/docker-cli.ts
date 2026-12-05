import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { runProcess } from '@orca/process-host'
import { resolveExecutableCommandAsync } from '../../shared/shell/command-resolution/node-cli-command-async-resolution'

export type DockerExecOutcome = {
  ok: boolean
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  spawnError?: string
  command: string
}

const DEFAULT_DOCKER_TIMEOUT_MS = 15_000
const DEFAULT_MAX_OUTPUT_BYTES = 4 * 1024 * 1024

function quoteForDisplay(token: string): string {
  if (/^[a-zA-Z0-9._/:=@+-]+$/.test(token)) {
    return token
  }
  return `"${token.replace(/(["\\$`])/g, '\\$1')}"`
}

export function formatDockerCommand(program: string, args: readonly string[]): string {
  return [program, ...args].map(quoteForDisplay).join(' ')
}

async function isRunnableBinary(candidatePath: string): Promise<boolean> {
  try {
    await access(candidatePath, process.platform === 'win32' ? constants.F_OK : constants.X_OK)
    return true
  } catch {
    return false
  }
}

export async function resolveDockerBinary(): Promise<string | null> {
  const names = process.platform === 'win32' ? ['docker.exe', 'docker'] : ['docker']
  for (const name of names) {
    const resolved = await resolveExecutableCommandAsync(name)
    if (resolved) {
      return resolved
    }
  }

  const fallbacks =
    process.platform === 'win32'
      ? [
          join(
            process.env.ProgramFiles ?? 'C:\\Program Files',
            'Docker',
            'Docker',
            'resources',
            'bin',
            'docker.exe'
          )
        ]
      : ['/usr/local/bin/docker', '/opt/homebrew/bin/docker', '/usr/bin/docker']

  for (const candidate of fallbacks) {
    if (await isRunnableBinary(candidate)) {
      return candidate
    }
  }
  return null
}

export async function execDocker(
  program: string,
  args: readonly string[],
  options: {
    cwd?: string
    env?: NodeJS.ProcessEnv
    input?: string
    timeoutMs?: number
    maxOutputBytes?: number
  } = {}
): Promise<DockerExecOutcome> {
  const command = formatDockerCommand(program, args)
  try {
    const result = await runProcess(
      {
        program,
        args,
        cwd: options.cwd,
        env: options.env,
        input: options.input,
        timeoutMs: options.timeoutMs ?? DEFAULT_DOCKER_TIMEOUT_MS,
        maxOutputBytes: options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES
      },
      'tail'
    )
    const stdout = stripVTControlCharacters(result.stdout)
    const stderr = stripVTControlCharacters(result.stderr)
    return {
      ok: result.code === 0 && !result.timedOut,
      code: result.code,
      stdout,
      stderr,
      timedOut: result.timedOut,
      command
    }
  } catch (error) {
    return {
      ok: false,
      code: null,
      stdout: '',
      stderr: '',
      timedOut: false,
      spawnError: error instanceof Error ? error.message : String(error),
      command
    }
  }
}

export function describeDockerDaemonError(outcome: DockerExecOutcome): string {
  if (outcome.spawnError) {
    return `Unable to run Docker CLI: ${outcome.spawnError}`
  }
  if (outcome.timedOut) {
    return 'Timed out waiting for Docker CLI response.'
  }
  const combined = `${outcome.stderr}\n${outcome.stdout}`.trim()
  if (/permission denied/i.test(combined)) {
    return 'Permission denied accessing the Docker socket. Check your user permissions for Docker.'
  }
  if (
    /cannot connect to the docker daemon|is the docker daemon running|error during connect|the system cannot find the file specified|connection refused/i.test(
      combined
    )
  ) {
    return 'Docker daemon is not running or unreachable. Start Docker Desktop or dockerd and retry.'
  }
  return combined.split(/\r?\n/)[0]?.trim() || 'Docker is unavailable.'
}
