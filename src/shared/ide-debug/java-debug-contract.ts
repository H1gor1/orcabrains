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

export type MavenJavaDebugTarget = {
  wrapper?: string
  args: string[]
  vmArgumentsProperty: 'spring-boot.run.jvmArguments' | 'exec.args'
}

export type JavaDebugStart = JavaDebugTarget & {
  worktreeId: string
  worktreePath: string
  breakpoints: NodeDebugBreakpoint[]
  editorBreakpoints?: NodeDebugBreakpoint[]
  env?: Record<string, string>
  maven?: MavenJavaDebugTarget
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
  setBreakpoints(worktreeId: string, breakpoints: NodeDebugBreakpoint[]): Promise<void>
  read(worktreeId: string): Promise<NodeDebugSnapshot | null>
  command(worktreeId: string, command: NodeDebugCommand): Promise<void>
}
