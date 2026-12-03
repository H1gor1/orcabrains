import type { RunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import type { WorkspaceProjectModule } from '@/components/right-sidebar/services/service-workspace'
import { buildRunShellCommand } from './run-configuration-launch-command'
import {
  isIntelliJJvmType,
  resolveIntelliJJvmLaunch,
  resolveIntelliJModule
} from './intellij-jvm-run-configurations'
import {
  createIntelliJRunPaths,
  ideaOption,
  intelliJRunConfigurationIdentity,
  xmlChild,
  xmlChildren,
  type IntelliJRunPaths,
  type IntelliJLaunch
} from './intellij-run-configuration-xml'

import {
  resolveJavaScriptTests,
  resolveKarma,
  resolveNode,
  resolveNpm
} from './intellij-javascript-run-configurations'

type LaunchContext = {
  workspacePath: string
  isWindows: boolean
  modules: readonly WorkspaceProjectModule[]
  wrappers: ReadonlySet<string>
}

function resolveShell(element: Element, paths: IntelliJRunPaths): IntelliJLaunch {
  const option = (name: string): string => ideaOption(element, name)
  const directory = paths.workspacePath(option('SCRIPT_WORKING_DIRECTORY'))
  if (option('EXECUTE_SCRIPT_FILE') === 'false') {
    throw new Error('IntelliJ shell configurations with inline script text are unavailable.')
  }
  const script = option('SCRIPT_PATH')
  if (!script) {
    throw new Error('The shell script path is missing.')
  }
  return {
    executable: paths.expanded(option('INTERPRETER_PATH')) || 'sh',
    args: [
      ...paths.words(option('INTERPRETER_OPTIONS')),
      paths.fullPath(script),
      ...paths.words(option('SCRIPT_OPTIONS'))
    ],
    directory
  }
}

function readEnvironment(
  element: Element,
  paths: IntelliJRunPaths
): {
  env: Record<string, string>
  envFiles: string[]
} {
  const envs = xmlChild(element, 'envs')
  const env = Object.fromEntries(
    (envs ? xmlChildren(envs, 'env') : []).flatMap((entry) => {
      const name = entry.getAttribute('name')
      const value = entry.getAttribute('value')
      return name && !/[=\0]/.test(name) && value !== null ? [[name, value]] : []
    })
  )
  const envFiles = Array.from(
    element.querySelectorAll(
      'option[name="envFilePaths"] option, envFilePaths path, envFilePaths envFilePath, envFilePaths option'
    )
  )
    .map((entry) => entry.getAttribute('value') ?? entry.getAttribute('path') ?? '')
    .filter(Boolean)
  const extension = xmlChildren(element, 'extension').find(
    (entry) => entry.getAttribute('name') === 'net.ashald.envfile'
  )
  if (extension && ideaOption(extension, 'IS_ENABLED') === 'true') {
    if (
      ideaOption(extension, 'IS_SUBST') === 'true' ||
      ideaOption(extension, 'IS_IGNORE_MISSING_FILES') === 'true'
    ) {
      throw new Error('The EnvFile configuration requires substitution or optional files.')
    }
    const entries = xmlChild(extension, 'ENTRIES')
    for (const entry of entries ? xmlChildren(entries, 'ENTRY') : []) {
      if (entry.getAttribute('IS_ENABLED') === 'false') {
        continue
      }
      const parser = entry.getAttribute('PARSER')
      const path = entry.getAttribute('PATH')
      if (!path && parser === 'runconfig') {
        continue
      }
      if ((parser && parser !== 'env') || entry.getAttribute('IS_EXECUTABLE') === 'true') {
        throw new Error('The EnvFile configuration uses an unsupported parser.')
      }
      if (path) {
        envFiles.push(path)
      }
    }
  }
  return { env, envFiles: [...new Set(envFiles.map((path) => paths.workspacePath(path)))] }
}

export function convertIntelliJRunConfiguration(
  element: Element,
  sourcePath: string,
  context: LaunchContext
): RunConfiguration | null {
  const identity = intelliJRunConfigurationIdentity(element)
  if (!identity) {
    return null
  }
  const { id, name, type } = identity
  const configuration: RunConfiguration = {
    id,
    name,
    command: '',
    directory: '',
    projectFile: { path: sourcePath, type }
  }
  const moduleName = xmlChild(element, 'module')?.getAttribute('name') ?? ''
  const module = resolveIntelliJModule(moduleName, context.modules)
  const paths = createIntelliJRunPaths(
    context.workspacePath,
    module?.directory ?? (!moduleName ? '' : undefined)
  )
  let kind: RunConfiguration['kind']
  try {
    if (
      ideaOption(element, 'PASS_PARENT_ENVS') === 'false' ||
      element.getAttribute('pass-parent-envs') === 'false'
    ) {
      throw new Error('This configuration requires launching without the parent environment.')
    }
    const tasks = xmlChild(element, 'method')
    if (
      tasks &&
      xmlChildren(tasks, 'option').some(
        (task) => task.getAttribute('enabled') === 'true' && task.getAttribute('name') !== 'Make'
      )
    ) {
      throw new Error('The configuration contains a before-launch task that requires IntelliJ.')
    }
    let launch: IntelliJLaunch
    if (isIntelliJJvmType(type)) {
      kind = type === 'SpringBootApplicationConfigurationType' ? 'spring-boot' : 'java'
      const workDir = ideaOption(element, 'WORKING_DIRECTORY')
      launch = resolveIntelliJJvmLaunch(
        element,
        type,
        paths,
        workDir
          ? paths.workspacePath(workDir)
          : type === 'JUnit' && module?.kind === 'Gradle'
            ? module.directory
            : '',
        module,
        context.wrappers,
        context.isWindows
      )
    } else {
      switch (type) {
        case 'js.build_tools.npm':
          kind = 'node'
          launch = resolveNpm(element, paths)
          break
        case 'NodeJSConfigurationType':
          kind = 'node'
          launch = resolveNode(element, paths)
          break
        case 'JavaScriptTestRunnerJest':
        case 'JavaScriptTestRunnerVitest':
          kind = 'node'
          launch = resolveJavaScriptTests(element, paths, type.endsWith('Vitest'))
          break
        case 'JavaScriptTestRunnerKarma':
          kind = 'node'
          launch = resolveKarma(element, paths)
          break
        case 'ShConfigurationType':
          launch = resolveShell(element, paths)
          break
        default:
          throw new Error(`IntelliJ configuration type “${type}” is unavailable.`)
      }
    }
    const { env, envFiles } = readEnvironment(element, paths)
    const hasCustomEnvironment = Object.keys(env).length > 0 || envFiles.length > 0
    return {
      ...configuration,
      directory: launch.directory,
      command: launch.executable
        ? buildRunShellCommand(launch.executable, launch.args, context.isWindows)
        : '',
      kind: launch.kind ?? kind,
      java: launch.java,
      node: launch.node,
      ...(launch.runtimeVersion ? { runtimeVersion: launch.runtimeVersion } : {}),
      projectFile: {
        path: sourcePath,
        type,
        ...(moduleName ? { moduleName } : {}),
        ...(module ? { moduleDirectory: module.directory } : {}),
        ...(launch.homeRelativeRuntime ? { homeRelativeRuntime: true } : {}),
        ...(launch.mavenDebug ? { mavenDebug: launch.mavenDebug } : {}),
        ...(hasCustomEnvironment ? { env, envFiles } : {})
      }
    }
  } catch (error) {
    return {
      ...configuration,
      kind,
      projectFile: {
        path: sourcePath,
        type,
        unavailable: error instanceof Error ? error.message : String(error)
      }
    }
  }
}
