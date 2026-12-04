import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { StringDecoder } from 'node:string_decoder'
import type {
  NodeDebugCommand,
  NodeDebugSnapshot
} from '../../../shared/ide-debug/node-debug-contract'
import {
  encodeJavaDebugBreakpoints,
  encodeJavaDebugLaunch,
  removeJavaDebugDirectory,
  spawnJavaDebugger,
  type JavaDebugLaunch
} from './java-debug-launch'
import source from './OrcaJavaDebugger.java?raw'
import { MavenDebugProcess, type MavenDebugLaunch } from './maven-debug-process'

const outputLimit = 48_000
const commandTimeout = 8_000
let nextPauseId = 1

export class JavaDebugSession {
  private child?: ReturnType<typeof spawnJavaDebugger>
  private maven?: MavenDebugProcess
  private connected = false
  private breakpointUpdate?: string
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

  constructor(private readonly launch: JavaDebugLaunch) {
    this.startupTimer = setTimeout(
      () => this.fail(new Error('The Java debugger did not start.')),
      launch.maven ? 120_000 : 25_000
    ).unref()
    void this.start()
  }

  private async start(): Promise<void> {
    let dir: string | undefined
    try {
      dir = await mkdtemp(join(tmpdir(), 'orca-java-debug-'))
      if (this.snapshot.status !== 'starting') {
        return
      }
      const file = join(dir, 'OrcaJavaDebugger.java')
      await writeFile(file, source, { mode: 0o600 })
      if (this.snapshot.status === 'starting') {
        this.spawn(dir, file)
      }
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)))
    } finally {
      if (!this.child) {
        if (dir) {
          await removeJavaDebugDirectory(dir, (error) => this.appendOutput(error))
        }
        this.finish(null)
      }
    }
  }

  private spawn(dir: string, file: string): void {
    const child = spawnJavaDebugger(this.launch.debuggerJava, dir, file)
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
      this.child = undefined
      void removeJavaDebugDirectory(dir, (error) => this.appendOutput(error))
      if (!this.maven) {
        this.finish(code)
      } else if (this.canRun) {
        this.killTimer = setTimeout(
          () => this.fail(new Error('The JVM disconnected while Maven was still running.')),
          8000
        ).unref()
      }
    })
    child.stdin?.write(encodeJavaDebugLaunch(this.launch) + (this.breakpointUpdate ?? ''))
  }

  get active(): boolean {
    return Boolean(this.maven) || this.snapshot.status === 'stopping' || this.canRun
  }

  private get canRun(): boolean {
    return (
      this.snapshot.status === 'starting' ||
      this.snapshot.status === 'running' ||
      this.snapshot.status === 'paused'
    )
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

  setBreakpoints(points: JavaDebugLaunch['editorBreakpoints']): void {
    if (this.canRun) {
      const update = encodeJavaDebugBreakpoints(this.launch.breakpoints, points)
      if (this.breakpointUpdate !== update) {
        this.breakpointUpdate = update
        this.child?.stdin?.write(update)
      }
    }
  }

  dispose(): void {
    if (this.canRun) {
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
    if (!this.canRun) {
      return
    }
    const decode = (index: number): string => Buffer.from(fields[index] ?? '', 'base64').toString()
    switch (event) {
      case 'listen':
        if (this.launch.maven && !this.maven && this.snapshot.status === 'starting') {
          this.spawnMaven(this.launch.maven, this.launch.cwd, fields[0] ?? '')
        }
        break
      case 'running':
        this.connected = true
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
        this.snapshot.pauseId = nextPauseId++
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

  private spawnMaven(launch: MavenDebugLaunch, cwd: string, port: string): void {
    try {
      this.maven = new MavenDebugProcess(
        launch,
        cwd,
        port,
        (text) => this.appendOutput(text),
        (error) => this.fail(error),
        (code) => this.finishMaven(code)
      )
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)))
    }
  }

  private finishMaven(code: number | null): void {
    this.maven = undefined
    this.snapshot.exitCode = code
    clearTimeout(this.killTimer)
    this.killTimer = undefined
    if (this.snapshot.status !== 'failed' && this.snapshot.status !== 'stopping') {
      if (this.connected) {
        this.snapshot.status = 'exited'
      } else {
        this.fail(
          new Error('Maven exited before the Java program could connect. Check the launch output.')
        )
      }
    }
    this.terminate()
    if (!this.child) {
      this.finish(code)
    }
  }

  private appendOutput(text: string): void {
    this.snapshot.output = (this.snapshot.output + text).slice(-outputLimit)
  }

  private clearPause(): void {
    delete this.snapshot.pauseId
    this.frames = []
    this.variables = []
    this.snapshot.frames = []
    this.snapshot.variables = []
  }

  private fail(error: Error): void {
    if (this.canRun) {
      this.snapshot.status = 'failed'
      this.snapshot.error = error.message
      this.terminate()
    }
  }

  private terminate(): void {
    clearTimeout(this.startupTimer)
    this.clearPause()
    this.pending?.settle(new Error(this.snapshot.error ?? 'The Java debugger is stopping.'))
    this.maven?.stop()
    // EOF lets the sidecar stop its debuggee before we force the launcher to exit.
    const child = this.child
    if (child) {
      child.stdin?.end()
      this.killTimer ??= setTimeout(() => child.kill('SIGKILL'), 4000).unref()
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
