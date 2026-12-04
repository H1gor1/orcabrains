import type { NodeRunToolchain } from '../node-runtime/node-run-toolchain-command'

export type NodeDebugTarget = {
  entry: string
  cwd: string
  args: string[]
  nodeOptions?: string[]
}

export type NodeDebugBreakpoint = { file: string; line: number }

export type NodeDebugStart = NodeDebugTarget & {
  worktreeId: string
  worktreePath: string
  breakpoints: NodeDebugBreakpoint[]
  runtime?: NodeRunToolchain
  env?: Record<string, string>
}

export type NodeDebugCommand = 'pause' | 'resume' | 'stepOver' | 'stepInto' | 'stepOut' | 'stop'

export type NodeDebugFrame = {
  id: string
  name: string
  file: string | null
  line: number
  column: number
}

export type NodeDebugVariable = { id: string; scope: string; name: string; value: string }

export type NodeDebugSnapshot = {
  status: 'starting' | 'running' | 'paused' | 'stopping' | 'exited' | 'failed'
  pauseId?: number
  output: string
  frames: NodeDebugFrame[]
  variables: NodeDebugVariable[]
  exitCode: number | null
  error: string | null
}

export type NodeDebugApi = {
  start(args: NodeDebugStart): Promise<void>
  read(worktreeId: string): Promise<NodeDebugSnapshot | null>
  command(worktreeId: string, command: NodeDebugCommand): Promise<void>
}
