import { rm } from 'node:fs/promises'
import { spawnProcess } from '@orca/process-host'
import { tmpdir } from 'node:os'
import { basename } from 'node:path'
import type { MavenDebugLaunch } from './maven-debug-process'

export type JavaDebugLaunch = {
  java: string
  debuggerJava: string
  root: string
  cwd: string
  mainClass: string
  jar?: string
  classpath: string[]
  sourceRoots: string[]
  vmArgs: string[]
  args: string[]
  env?: Record<string, string>
  maven?: MavenDebugLaunch
  breakpoints: { path: string; line: number }[]
  editorBreakpoints: { path: string; line: number }[]
}

export function spawnJavaDebugger(java: string, dir: string, file: string) {
  const {
    JDK_JAVA_OPTIONS: _jdkOptions,
    JAVA_TOOL_OPTIONS: _toolOptions,
    _JAVA_OPTIONS,
    ...env
  } = process.env
  return spawnProcess({
    program: java,
    args: ['--add-modules', 'jdk.jdi', '-cp', dir, file, basename(dir)],
    env,
    cwd: tmpdir(),
    stdio: ['pipe', 'pipe', 'pipe']
  })
}

export function encodeJavaDebugLaunch(launch: JavaDebugLaunch): string {
  const fields = [launch.root, launch.cwd, launch.java, launch.mainClass, launch.jar ?? '']
  for (const list of [launch.classpath, launch.sourceRoots, launch.vmArgs, launch.args]) {
    fields.push(String(list.length), ...list)
  }
  const environment = Object.entries(launch.env ?? {})
  fields.push(launch.maven ? 'maven' : '', String(environment.length), ...environment.flat())
  const breakpoints = [...launch.breakpoints, ...launch.editorBreakpoints]
  fields.push(String(breakpoints.length))
  for (const { path, line } of breakpoints) {
    fields.push(path, String(line))
  }
  return `${fields.map((field) => Buffer.from(field).toString('base64')).join('\n')}\n`
}

export function encodeJavaDebugBreakpoints(
  manual: JavaDebugLaunch['breakpoints'],
  editor: JavaDebugLaunch['editorBreakpoints']
): string {
  const breakpoints = [...manual, ...editor]
  if (breakpoints.length > 64) {
    throw new Error('Use at most 64 Java breakpoints.')
  }
  const fields = breakpoints.flatMap(({ path, line }) => [
    Buffer.from(path).toString('base64'),
    String(line)
  ])
  return `${['breakpoints', ...fields].join('\t')}\n`
}

export async function removeJavaDebugDirectory(
  dir: string,
  onError: (message: string) => void
): Promise<void> {
  await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch((error) =>
    onError(`\nCould not remove the Java debugger's temporary files: ${String(error)}\n`)
  )
}
