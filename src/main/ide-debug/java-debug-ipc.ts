import { access, constants, stat } from 'node:fs/promises'
import { delimiter, dirname, extname, resolve } from 'node:path'
import { z } from 'zod'
import type { MavenJavaDebugTarget } from '../../shared/ide-debug/java-debug-contract'
import { mergeCommandEnvironment } from '../../shared/shell/launch/command-environment'
import { resolveCommandOnLocalPath } from '../ipc/command-path/command-path-resolver'
import type { IpcHandleRegistrar } from '../ipc/lazy-ipc-handle-group'
import { resolveJavaExecutable } from '../java/java-executable'
import { resolveJavaDebuggerExecutable, resolveJavaRunHome } from '../java/java-run-toolchain'
import type { Store } from '../persistence/loading-store/store'
import {
  assertDebugMainFrame,
  authorizeDebugBreakpoints,
  authorizeDebugPath,
  authorizeLocalDebugWorkspace,
  debugArgumentsSchema,
  debugBreakpointsSchema,
  debugPathSchema,
  registerWorkspaceDebugHandlers,
  workspaceDebugStartFields
} from './workspace-debug-ipc'

const javaMainClassPattern =
  /^[\p{ID_Start}_$][\p{ID_Continue}$]*(?:\.[\p{ID_Start}_$][\p{ID_Continue}$]*)*$/u
const javaDebugStartSchema = z.lazy(() =>
  z
    .object({
      ...workspaceDebugStartFields(),
      mainClass: z.string().max(1024),
      editorBreakpoints: debugBreakpointsSchema.optional(),
      jar: debugPathSchema.optional(),
      javaHome: debugPathSchema.optional(),
      classpath: z.array(debugPathSchema).max(256),
      sourceRoots: z.array(debugPathSchema).max(64),
      vmArgs: debugArgumentsSchema,
      maven: z
        .object({
          wrapper: debugPathSchema.optional(),
          args: debugArgumentsSchema,
          vmArgumentsProperty: z.enum(['spring-boot.run.jvmArguments', 'exec.args'])
        })
        .optional()
    })
    .refine((input) => input.breakpoints.length + (input.editorBreakpoints?.length ?? 0) <= 64, {
      message: 'Use at most 64 Java breakpoints.'
    })
)

const javaToolchainSchema = z.lazy(() =>
  z.object({
    worktreeId: z.string().min(1).max(8192),
    worktreePath: debugPathSchema,
    javaHome: debugPathSchema.optional(),
    sdkName: z.string().min(1).max(1024).optional(),
    explicitSdk: z.boolean().optional(),
    requireCompiler: z.boolean().optional(),
    version: z.int().min(5).max(99).optional()
  })
)

async function findJavaSourceRoots(
  root: string,
  cwd: string,
  configured: string[]
): Promise<string[]> {
  const resolveDirectory = async (path: string): Promise<string> => {
    const source = await authorizeDebugPath(root, resolve(cwd, path))
    if (!(await stat(source)).isDirectory()) {
      throw new Error('Select an existing Java source directory.')
    }
    return source
  }
  const roots = configured.length
    ? await Promise.all(configured.map(resolveDirectory))
    : await Promise.all(
        ['src/main/java', 'src/test/java', 'src'].map((path) =>
          resolveDirectory(path).catch(() => null)
        )
      )
  return [...new Set([...roots.filter((path) => path !== null), cwd, root])]
}

async function prepareMavenDebug(
  root: string,
  cwd: string,
  java: string,
  target: MavenJavaDebugTarget,
  javaHome?: string,
  importedEnvironment?: Record<string, string>
) {
  const env = { ...mergeCommandEnvironment(process.env, importedEnvironment, process.platform) }
  const pathKey =
    process.platform === 'win32'
      ? (Object.keys(env).find((name) => name.toUpperCase() === 'PATH') ?? 'Path')
      : 'PATH'
  const javaBin = dirname(java)
  env[pathKey] = [javaBin, env[pathKey]].filter(Boolean).join(delimiter)
  if (javaHome) {
    env.JAVA_HOME = javaHome
  }
  let program: string | null
  if (target.wrapper) {
    program = await authorizeDebugPath(root, target.wrapper)
    if (!(await stat(program).catch(() => null))?.isFile()) {
      throw new Error('The Maven wrapper could not be found in the workspace.')
    }
    if (process.platform !== 'win32') {
      await access(program, constants.X_OK).catch(() => {
        throw new Error('Make the Maven wrapper executable before debugging.')
      })
    }
  } else {
    program = await resolveCommandOnLocalPath('mvn', { cwd, env })
    if (!program) {
      throw new Error('Install Maven or add a Maven wrapper to debug this configuration.')
    }
  }
  return { ...target, program, env }
}

export function registerJavaDebugHandlers(store: Store, ipc: IpcHandleRegistrar): void {
  ipc.handle('javaDebug:resolveJavaHome', async (event, input: unknown) => {
    assertDebugMainFrame(event)
    const request = javaToolchainSchema.parse(input)
    await authorizeLocalDebugWorkspace(store, request.worktreePath)
    assertDebugMainFrame(event)
    return resolveJavaRunHome(request)
  })
  registerWorkspaceDebugHandlers(
    store,
    ipc,
    'javaDebug',
    javaDebugStartSchema,
    async (input, root) => {
      const mainClass = input.mainClass.trim()
      if (!input.maven && (input.jar ? mainClass !== '' : !javaMainClassPattern.test(mainClass))) {
        throw new Error('Choose an executable JAR or enter a fully qualified Java main class.')
      }
      const [java, cwd, breakpoints, editorBreakpoints] = await Promise.all([
        resolveJavaExecutable(input.javaHome),
        authorizeDebugPath(root, input.cwd),
        authorizeDebugBreakpoints(root, input.breakpoints),
        authorizeDebugBreakpoints(root, input.editorBreakpoints ?? [])
      ])
      if (!java) {
        throw new Error(
          input.javaHome
            ? 'Enter the absolute path to a JDK containing a Java executable.'
            : 'Install a JDK and set JAVA_HOME or add java to PATH.'
        )
      }
      if (!(await stat(cwd)).isDirectory()) {
        throw new Error('Select an existing Java working directory.')
      }
      const [jar, sourceRoots, debuggerJava, maven] = await Promise.all([
        input.jar ? authorizeDebugPath(root, resolve(cwd, input.jar)) : undefined,
        findJavaSourceRoots(root, cwd, input.sourceRoots),
        resolveJavaDebuggerExecutable(java),
        input.maven && prepareMavenDebug(root, cwd, java, input.maven, input.javaHome, input.env)
      ])
      if (jar && (extname(jar).toLowerCase() !== '.jar' || !(await stat(jar)).isFile())) {
        throw new Error('Select an executable .jar file in the workspace.')
      }
      const classpath = input.classpath.map((entry) => resolve(cwd, entry))
      const { JavaDebugSession } = await import('./java/java-debug-session')
      return () =>
        new JavaDebugSession({
          java,
          debuggerJava,
          root,
          cwd,
          mainClass,
          jar,
          classpath,
          sourceRoots,
          vmArgs: input.vmArgs,
          args: input.args,
          env: input.env,
          maven,
          breakpoints,
          editorBreakpoints
        })
    }
  )
}
