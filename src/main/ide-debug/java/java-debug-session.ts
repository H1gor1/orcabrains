import { spawnProcess } from '@orca/process-host'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { createInterface } from 'node:readline'
import { StringDecoder } from 'node:string_decoder'
import type {
  NodeDebugCommand,
  NodeDebugSnapshot
} from '../../../shared/ide-debug/node-debug-contract'
import source from './OrcaJavaDebugger.java?raw'

type JavaDebugLaunch = {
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
  breakpoints: { path: string; line: number }[]
}

const outputLimit = 48_000
const startupTimeout = 25_000
const commandTimeout = 8_000

function encodeLaunch(launch: JavaDebugLaunch): string {
  const fields = [launch.root, launch.cwd, launch.java, launch.mainClass, launch.jar ?? '']
  for (const list of [launch.classpath, launch.sourceRoots, launch.vmArgs, launch.args]) {
    fields.push(String(list.length), ...list)
  }
  fields.push(String(launch.breakpoints.length))
  for (const { path, line } of launch.breakpoints) {
    fields.push(path, String(line))
  }
  return `${fields.map((field) => Buffer.from(field).toString('base64')).join('\n')}\n`
}

export class JavaDebugSession {
  private child?: ReturnType<typeof spawnProcess>
  private readonly decoders = { stdout: new StringDecoder(), stderr: new StringDecoder() }
  private readonly startupTimer: NodeJS.Timeout
  private killTimer?: NodeJS.Timeout
  private pending?: { settle: (error?: Error) => void }
  private frames: NodeDebugSnapshot['frames'] = []
  private variables: NodeDebugSnapshot['variables'] = []
  private diagnostics = ''
  readonly snapshot: NodeDebugSnapshot = {
    status: 'starting',
    output: '',
    frames: [],
    variables: [],
    exitCode: null,
    error: null
  }

  constructor(launch: JavaDebugLaunch) {
    this.startupTimer = setTimeout(
      () => this.fail(new Error('The Java debugger did not start.')),
      startupTimeout
    ).unref()
    void this.start(launch)
  }

  private async start(launch: JavaDebugLaunch): Promise<void> {
    let dir: string | undefined
    try {
      dir = await mkdtemp(join(tmpdir(), 'orca-java-debug-'))
      if (this.snapshot.status !== 'starting') {
        return
      }
      const file = join(dir, 'OrcaJavaDebugger.java')
      await writeFile(file, source, { mode: 0o600 })
      if (this.snapshot.status === 'starting') {
        this.spawn(launch, dir, file)
      }
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)))
    } finally {
      if (!this.child) {
        if (dir) {
          await this.removeTempDir(dir)
        }
        this.finish(null)
      }
    }
  }

  private spawn(launch: JavaDebugLaunch, dir: string, file: string): void {
    const {
      JDK_JAVA_OPTIONS: _jdkOptions,
      JAVA_TOOL_OPTIONS: _toolOptions,
      _JAVA_OPTIONS,
      ...env
    } = process.env
    const child = spawnProcess({
      program: launch.debuggerJava,
      args: ['--add-modules', 'jdk.jdi', '-cp', dir, file, basename(dir)],
      env,
      cwd: tmpdir(),
      stdio: ['pipe', 'pipe', 'pipe']
    })
    this.child = child
    if (child.stdout) {
      child.stdout.on('error', (error) => this.fail(error))
      createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) =>
        this.readMessage(line)
      )
    }
    child.stderr?.on('error', (error) => this.fail(error))
    child.stderr?.setEncoding('utf8').on('data', (chunk: string) => {
      this.diagnostics = (this.diagnostics + chunk).slice(-4096)
      this.appendOutput(chunk)
    })
    child.stdin?.on('error', (error) => this.fail(error))
    child.once('error', (error) => this.fail(error))
    child.once('close', (code) => {
      clearTimeout(this.killTimer)
      void this.removeTempDir(dir).then(() => this.finish(code))
    })
    child.stdin?.write(encodeLaunch(launch))
  }

  get active(): boolean {
    return this.snapshot.status !== 'exited' && this.snapshot.status !== 'failed'
  }

  async command(command: NodeDebugCommand): Promise<void> {
    if (command === 'stop') {
      this.dispose()
      return
    }
    const expected = command === 'pause' ? 'running' : 'paused'
    const input = this.child?.stdin
    if (this.snapshot.status !== expected || this.pending || !input?.writable) {
      throw new Error('The debugger is not ready for this command.')
    }
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => this.fail(new Error('The Java debugger command timed out.')),
        commandTimeout
      ).unref()
      this.pending = {
        settle: (error) => {
          clearTimeout(timer)
          this.pending = undefined
          if (error) {
            reject(error)
          } else {
            resolve()
          }
        }
      }
      input.write(`${command}\n`)
    })
  }

  dispose(): void {
    if (this.active && this.snapshot.status !== 'stopping') {
      this.snapshot.status = 'stopping'
      this.terminate()
    }
  }

  private readMessage(line: string): void {
    const [event, ...fields] = line.split('\t')
    if ((event === 'stdout' || event === 'stderr') && fields[0] !== undefined) {
      this.appendOutput(this.decoders[event].write(Buffer.from(fields[0], 'base64')))
      return
    }
    if (event === 'exit' && fields[0] !== undefined) {
      this.snapshot.exitCode = Number(fields[0])
      if (this.active) {
        this.snapshot.status = 'exited'
      }
      this.clearPause()
      clearTimeout(this.startupTimer)
      return
    }
    if (!this.active || this.snapshot.status === 'stopping') {
      return
    }
    const decode = (index: number): string => Buffer.from(fields[index] ?? '', 'base64').toString()
    switch (event) {
      case 'running':
        clearTimeout(this.startupTimer)
        this.clearPause()
        this.snapshot.status = 'running'
        break
      case 'frame':
        this.frames.push({
          id: String(this.frames.length),
          name: decode(0),
          file: decode(1) || null,
          line: Number(fields[2]),
          column: 1
        })
        break
      case 'local':
        this.variables.push({
          id: String(this.variables.length),
          scope: 'local',
          name: decode(0),
          value: decode(1)
        })
        break
      case 'paused':
        this.snapshot.frames = this.frames
        this.snapshot.variables = this.variables
        this.frames = []
        this.variables = []
        this.snapshot.status = 'paused'
        break
      case 'ok':
        this.pending?.settle()
        break
      case 'rejected':
        this.pending?.settle(new Error(decode(0)))
        break
      case 'failed':
        this.fail(new Error(decode(0)))
        break
    }
  }

  private appendOutput(text: string): void {
    this.snapshot.output = (this.snapshot.output + text).slice(-outputLimit)
  }

  private clearPause(): void {
    this.frames = []
    this.variables = []
    this.snapshot.frames = []
    this.snapshot.variables = []
  }

  private fail(error: Error): void {
    if (this.active && this.snapshot.status !== 'stopping') {
      this.snapshot.status = 'failed'
      this.snapshot.error = error.message
      this.terminate()
    }
  }

  private terminate(): void {
    clearTimeout(this.startupTimer)
    this.clearPause()
    this.pending?.settle(new Error(this.snapshot.error ?? 'The Java debugger is stopping.'))
    // EOF lets the sidecar stop its debuggee before we force the launcher to exit.
    const child = this.child
    if (child) {
      child.stdin?.end()
      this.killTimer ??= setTimeout(() => child.kill('SIGKILL'), 4000).unref()
    }
  }

  private async removeTempDir(dir: string): Promise<void> {
    try {
      await rm(dir, { recursive: true, force: true, maxRetries: 3 })
    } catch (error) {
      this.appendOutput(
        `\nCould not remove the Java debugger's temporary files: ${String(error)}\n`
      )
    }
  }

  private finish(code: number | null): void {
    clearTimeout(this.startupTimer)
    for (const decoder of Object.values(this.decoders)) {
      this.appendOutput(decoder.end())
    }
    this.pending?.settle(new Error('The Java debugger closed.'))
    this.clearPause()
    if (this.snapshot.status === 'stopping') {
      this.snapshot.status = 'exited'
    } else if (this.active) {
      this.snapshot.status = 'failed'
      this.snapshot.error = this.diagnostics.trim() || 'The Java debugger closed unexpectedly.'
    }
    this.snapshot.exitCode ??= code
  }
}
