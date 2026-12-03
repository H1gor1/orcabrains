import { spawnProcess } from '@orca/process-host'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { delimiter, dirname, relative } from 'node:path'
import { withoutNodeOptions } from './node-debug-runtime'
import { mergeCommandEnvironment } from '../../shared/shell/launch/command-environment'
import { isDescendantOrEqualExact } from '../filesystem/local-file-io/filesystem-path-containment'
import type {
  NodeDebugCommand,
  NodeDebugFrame,
  NodeDebugSnapshot
} from '../../shared/ide-debug/node-debug-contract'
import { NodeInspectorConnection } from './node-inspector-connection'
import {
  inspectorPropertiesSchema,
  type InspectorEvent,
  type InspectorFrame
} from './node-inspector-protocol'
type DebugLaunch = {
  node: string
  root: string
  entry: string
  cwd: string
  args: string[]
  nodeOptions?: string[]
  env?: Record<string, string>
  breakpoints: { path: string; line: number }[]
}

const outputLimit = 48_000
const commands = {
  pause: 'Debugger.pause',
  resume: 'Debugger.resume',
  stepOver: 'Debugger.stepOver',
  stepInto: 'Debugger.stepInto',
  stepOut: 'Debugger.stepOut'
} as const

export class NodeDebugSession {
  private readonly child: ReturnType<typeof spawnProcess>
  private inspector: NodeInspectorConnection | undefined
  private readonly scripts = new Map<string, string>()
  private startupStderr = ''
  private defaultContextId: number | undefined
  private disconnecting = false
  private pauseVersion = 0
  private startupTimer: NodeJS.Timeout
  private killTimer?: NodeJS.Timeout
  readonly snapshot: NodeDebugSnapshot = {
    status: 'starting',
    output: '',
    frames: [],
    variables: [],
    exitCode: null,
    error: null
  }

  constructor(private readonly launch: DebugLaunch) {
    const env = mergeCommandEnvironment(
      withoutNodeOptions(process.env),
      launch.env,
      process.platform
    )!
    const pathKey =
      process.platform === 'win32'
        ? (Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'Path')
        : 'PATH'
    env[pathKey] = [dirname(launch.node), env[pathKey]].filter(Boolean).join(delimiter)
    this.child = spawnProcess({
      program: launch.node,
      args: [
        ...(launch.nodeOptions ?? []),
        '--inspect-brk=127.0.0.1:0',
        '--',
        launch.entry,
        ...launch.args
      ],
      cwd: launch.cwd,
      env,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    this.startupTimer = setTimeout(
      () => this.fail(new Error('Node inspector did not start.')),
      8000
    )
    this.child.stdout?.setEncoding('utf8').on('data', (chunk: string) => this.appendOutput(chunk))
    this.child.stderr?.setEncoding('utf8').on('data', (chunk: string) => this.readStderr(chunk))
    this.child.once('error', (error) => this.fail(error))
    this.child.once('close', (code) => {
      clearTimeout(this.startupTimer)
      clearTimeout(this.killTimer)
      this.appendOutput(this.startupStderr)
      this.startupStderr = ''
      this.disconnecting = true
      this.inspector?.close()
      if (this.snapshot.status !== 'failed') {
        this.snapshot.status = 'exited'
      }
      this.snapshot.exitCode = code
      this.clearPause()
    })
  }

  get active(): boolean {
    return !['exited', 'failed'].includes(this.snapshot.status)
  }

  async command(command: NodeDebugCommand): Promise<void> {
    if (command === 'stop') {
      if (this.active) {
        this.snapshot.status = 'stopping'
        this.terminate()
      }
      return
    }
    const expectedStatus = command === 'pause' ? 'running' : 'paused'
    if (this.snapshot.status !== expectedStatus || !this.inspector) {
      throw new Error('The debugger is not ready for this command.')
    }
    await this.inspector.request({ method: commands[command] })
  }

  dispose(): void {
    if (this.active) {
      void this.command('stop')
    }
  }

  private appendOutput(chunk: string): void {
    this.snapshot.output = (this.snapshot.output + chunk).slice(-outputLimit)
  }

  private readStderr(chunk: string): void {
    if (this.inspector || this.snapshot.status !== 'starting') {
      this.appendOutput(chunk)
      return
    }
    this.startupStderr = (this.startupStderr + chunk).slice(-4096)
    const banner =
      /^Debugger listening on (ws:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/[a-f0-9-]{36})\r?\n/m.exec(
        this.startupStderr
      )
    if (!banner?.[1]) {
      return
    }
    this.appendOutput(this.startupStderr.replace(banner[0], ''))
    this.startupStderr = ''
    this.inspector = new NodeInspectorConnection(
      banner[1],
      () => void this.initialize().catch((error: Error) => this.fail(error)),
      (event) => this.handleEvent(event),
      (error) => {
        if (!this.disconnecting && this.active) {
          this.fail(error ?? new Error('Node inspector disconnected unexpectedly.'))
        }
      }
    )
  }

  private async initialize(): Promise<void> {
    const inspector = this.inspector!
    await inspector.request({ method: 'Runtime.enable' })
    await inspector.request({ method: 'Debugger.enable' })
    for (const breakpoint of this.launch.breakpoints) {
      await inspector.request({
        method: 'Debugger.setBreakpointByUrl',
        params: {
          url: pathToFileURL(breakpoint.path).href,
          lineNumber: breakpoint.line - 1
        }
      })
    }
    if (this.disconnecting) {
      return
    }
    this.snapshot.status = 'running'
    await inspector.request({ method: 'Runtime.runIfWaitingForDebugger' })
    clearTimeout(this.startupTimer)
  }

  private handleEvent(event: InspectorEvent): void {
    if (this.disconnecting) {
      return
    }
    switch (event.method) {
      case 'Debugger.scriptParsed': {
        const { scriptId, url } = event.params
        this.scripts.set(scriptId, url)
        break
      }
      case 'Debugger.paused':
        void this.setPause(event.params.callFrames)
        break
      case 'Debugger.resumed':
        this.snapshot.status = 'running'
        this.clearPause()
        break
      case 'Runtime.executionContextCreated': {
        const { context } = event.params
        if (context.auxData?.isDefault || this.defaultContextId === undefined) {
          this.defaultContextId = context.id
        }
        break
      }
      case 'Runtime.executionContextDestroyed': {
        const { executionContextId } = event.params
        if (executionContextId === this.defaultContextId) {
          this.disconnecting = true
          this.inspector?.close()
        }
        break
      }
    }
  }

  private async setPause(frames: InspectorFrame[]): Promise<void> {
    this.clearPause()
    this.snapshot.status = 'paused'
    this.snapshot.frames = frames.slice(0, 32).map((frame) => this.frameLocation(frame))
    const pauseVersion = this.pauseVersion
    const scopes = frames[0]?.scopeChain
      .filter((scope) => ['local', 'block', 'closure', 'catch', 'script'].includes(scope.type))
      .slice(0, 5)
    const values = await Promise.all(
      (scopes ?? []).map(async ({ type, object }) => {
        const { objectId } = object
        if (!objectId || !this.inspector) {
          return []
        }
        const response = await this.inspector
          .request({
            method: 'Runtime.getProperties',
            params: { objectId, ownProperties: true, generatePreview: false }
          })
          .catch(() => null)
        const properties = inspectorPropertiesSchema.safeParse(response)
        if (!properties.success) {
          return []
        }
        return properties.data.result.slice(0, 40).map(({ name, value, get }) => ({
          id: JSON.stringify([objectId, name]),
          scope: type,
          name,
          value: (
            value?.description ??
            (value && 'value' in value ? String(value.value) : get ? '[Getter]' : 'undefined')
          ).slice(0, 500)
        }))
      })
    )
    if (this.pauseVersion === pauseVersion) {
      this.snapshot.variables = values.flat()
    }
  }

  private frameLocation(frame: InspectorFrame): NodeDebugFrame {
    const url = this.scripts.get(frame.location.scriptId)
    let file: string | null = null
    if (url?.startsWith('file:')) {
      try {
        const path = fileURLToPath(url)
        if (isDescendantOrEqualExact(path, this.launch.root)) {
          file = relative(this.launch.root, path)
        }
      } catch {
        // Some inspector frames refer to virtual scripts.
      }
    }
    return {
      id: frame.callFrameId,
      name: frame.functionName || '(anonymous)',
      file,
      line: frame.location.lineNumber + 1,
      column: (frame.location.columnNumber ?? 0) + 1
    }
  }

  private clearPause(): void {
    this.pauseVersion++
    this.snapshot.frames = []
    this.snapshot.variables = []
  }

  private fail(error: Error): void {
    if (this.snapshot.status === 'stopping' || !this.active) {
      return
    }
    this.snapshot.status = 'failed'
    this.snapshot.error = error.message
    this.terminate()
  }

  private terminate(): void {
    clearTimeout(this.startupTimer)
    this.disconnecting = true
    this.child.kill()
    this.inspector?.close()
    this.killTimer ??= setTimeout(() => this.child.kill('SIGKILL'), 1500).unref()
  }
}
