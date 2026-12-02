import type {
  NodeDebugBreakpoint,
  NodeDebugCommand,
  NodeDebugSnapshot
} from './node-debug-contract'

export type JavaDebugTarget = {
  mainClass: string
  jar?: string
  javaHome?: string
  classpath: string[]
  sourceRoots: string[]
  vmArgs: string[]
  args: string[]
  cwd: string
}

export type JavaDebugStart = JavaDebugTarget & {
  worktreeId: string
  worktreePath: string
  breakpoints: NodeDebugBreakpoint[]
}

export type JavaDebugApi = {
  start(args: JavaDebugStart): Promise<void>
  read(worktreeId: string): Promise<NodeDebugSnapshot | null>
  command(worktreeId: string, command: NodeDebugCommand): Promise<void>
}
