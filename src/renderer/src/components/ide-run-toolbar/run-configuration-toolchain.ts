import type { RunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import { projectParentPath } from '@/components/right-sidebar/services/project-discovery-files'
import {
  isLocalDesktopWorkspace,
  isWindowsWorkspaceTarget
} from './run-configuration-launch-command'
import { readJavaRunRequirement, readJavaRunToolchain } from './java-run-toolchain'
import { withHostJava, withJavaHome } from './java-run-shell-command'
import { resolveNodeRunToolchain, buildNodeRunToolchainCommand } from './node-run-toolchain'

function javaConfigurationRuntime(
  directory: string,
  configuration?: Pick<RunConfiguration, 'runtimeVersion' | 'java' | 'projectFile'>,
  env?: Record<string, string>
) {
  const chosen = configuration?.runtimeVersion?.trim() || configuration?.java?.javaHome?.trim()
  const fromPath = chosen && /[\\/]/.test(chosen)
  return {
    directory: configuration?.projectFile?.moduleDirectory ?? directory,
    moduleName: configuration?.projectFile?.moduleName,
    javaHome: fromPath ? chosen : chosen ? undefined : env?.JAVA_HOME,
    sdkName: fromPath ? undefined : chosen,
    explicitSdk: !fromPath && Boolean(chosen),
    requireCompiler: !configuration?.java
  }
}

export function resolveJavaConfigurationToolchain(
  workspace: ServiceWorkspace,
  directory: string,
  configuration?: Pick<RunConfiguration, 'runtimeVersion' | 'java' | 'projectFile'>,
  env?: Record<string, string>
) {
  return readJavaRunToolchain(workspace, javaConfigurationRuntime(directory, configuration, env))
}

export function resolveNodeConfigurationToolchain(
  workspace: ServiceWorkspace,
  directory: string,
  configuration?: RunConfiguration,
  entryFile = configuration?.node?.entry
) {
  const executable = configuration?.runtimeVersion?.trim()
  const dirs = [configuration?.projectFile?.moduleDirectory]
  if (configuration?.projectFile?.type === 'js.build_tools.npm') {
    dirs.push(directory)
  }
  if (entryFile) {
    dirs.push(projectParentPath(entryFile.replace(/\\/g, '/')))
  }
  dirs.push(directory)
  return resolveNodeRunToolchain(
    workspace,
    dirs.filter((path): path is string => path !== undefined),
    executable
      ? { executable, homeRelative: configuration?.projectFile?.homeRelativeRuntime }
      : undefined
  )
}

export async function applyRunToolchain(args: {
  workspace: ServiceWorkspace
  directory: string
  command: string
  kind: 'java' | 'spring-boot' | 'node' | 'shell' | 'docker-compose'
  configuration?: RunConfiguration
  entryFile?: string
  env?: Record<string, string>
}): Promise<string> {
  const { workspace, directory, command, kind, configuration, entryFile, env } = args
  const isWindows = isWindowsWorkspaceTarget(workspace)
  if (kind === 'java' || kind === 'spring-boot') {
    const options = javaConfigurationRuntime(directory, configuration, env)
    if (!isLocalDesktopWorkspace(workspace)) {
      const requirement = await readJavaRunRequirement(workspace, options)
      const sdkVersion = Number(
        /(?:^|[^\d.])(?:1\.)?(\d{1,2})(?=$|[.\s_+-])/.exec(requirement.sdkName ?? '')?.[1]
      )
      if (
        options.explicitSdk &&
        sdkVersion &&
        requirement.version &&
        sdkVersion < requirement.version
      ) {
        throw new Error(
          `The project requires Java ${requirement.version}. Select that JDK or a newer one.`
        )
      }
      const version = Math.max(requirement.version ?? 0, sdkVersion || 0) || undefined
      return withHostJava(
        command,
        {
          ...requirement,
          version,
          javaHome: options.javaHome,
          requireCompiler: options.requireCompiler
        },
        isWindows
      )
    }
    const javaHome = await readJavaRunToolchain(workspace, options)
    return javaHome ? withJavaHome(command, javaHome, isWindows) : command
  }
  if (kind === 'node') {
    const toolchain = await resolveNodeConfigurationToolchain(
      workspace,
      directory,
      configuration,
      entryFile
    )
    return toolchain ? buildNodeRunToolchainCommand(command, toolchain, isWindows) : command
  }
  return command
}
