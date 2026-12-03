import { runProcess } from '@orca/process-host'
import { stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { satisfies } from 'semver'
import {
  buildNodeRunToolchainCommand,
  type NodeRunToolchain
} from '../../shared/node-runtime/node-run-toolchain-command'
import { resolveExecutableCommandAsync } from '../../shared/shell/command-resolution/node-cli-command-async-resolution'

export function withoutNodeOptions(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { NODE_OPTIONS: _nodeOptions, ...clean } = env
  return clean
}

export async function resolveNodeDebugRuntime(
  cwd: string,
  requirement?: NodeRunToolchain
): Promise<string | null> {
  if (!requirement) {
    return resolveExecutableCommandAsync('node')
  }
  const env = withoutNodeOptions(process.env)
  if (process.platform !== 'win32') {
    const command = buildNodeRunToolchainCommand('node -p process.execPath', requirement, false)
    const result = await runProcess({
      program: '/bin/sh',
      args: ['-c', command],
      cwd,
      env,
      timeoutMs: 8_000,
      maxOutputBytes: 16_384
    })
    const executable = result.stdout.trim()
    if (result.code === 0 && isAbsolute(executable) && (await stat(executable)).isFile()) {
      return executable
    }
  } else if ('interpreter' in requirement) {
    const { executable, homeRelative } = requirement.interpreter
    const path = homeRelative ? join(homedir(), executable) : executable
    if (/[\\/]/.test(path)) {
      const resolved = resolve(cwd, path)
      if ((await stat(resolved).catch(() => null))?.isFile()) {
        return resolved
      }
    } else {
      const resolved = await resolveExecutableCommandAsync(path)
      if (resolved) {
        return resolved
      }
    }
  } else {
    const path = await resolveExecutableCommandAsync('node')
    if (path) {
      const version = await runProcess({
        program: path,
        args: ['--version'],
        cwd,
        env,
        timeoutMs: 2_000
      })
      if (version.code === 0 && satisfies(version.stdout.trim(), requirement.version)) {
        return path
      }
    }
  }
  const expected =
    'interpreter' in requirement ? requirement.interpreter.executable : requirement.version
  throw new Error(
    `Node.js “${expected}” is unavailable for debugging. Select the path to its installed executable in the run configuration.`
  )
}
