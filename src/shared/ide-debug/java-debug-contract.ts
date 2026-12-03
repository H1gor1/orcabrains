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

export type JavaToolchainRequest = {
  worktreeId: string
  worktreePath: string
  javaHome?: string
  sdkName?: string
  explicitSdk?: boolean
  requireCompiler?: boolean
  version?: number
}

export type JavaDebugApi = {
  resolveJavaHome(args: JavaToolchainRequest): Promise<string | undefined>
  start(args: JavaDebugStart): Promise<void>
  read(worktreeId: string): Promise<NodeDebugSnapshot | null>
  command(worktreeId: string, command: NodeDebugCommand): Promise<void>
}
