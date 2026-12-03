import { translate } from '@/i18n/i18n'
import {
  inferRunConfigurationKind,
  type RunConfiguration
} from '@/components/right-sidebar/services/run-configuration-storage'
import { workspaceRelativeDirectory } from '@/components/right-sidebar/services/project-manifests'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import {
  failServiceRun,
  forgetServiceRun,
  launchTerminalCommand,
  runServiceConfiguration,
  serviceRunIsActive,
  serviceRunKey,
  stopServiceRun,
  updateServiceRun,
  useServiceRuns
} from '@/components/right-sidebar/services/run-service-configuration'
import { runDockerComposeAction } from './docker-compose-launch'
import {
  getCurrentFileExecutionSpec,
  getLocalDockerServicesBridge,
  isWindowsWorkspaceTarget,
  type ActiveEditorFile
} from './run-configuration-launch-command'
import { projectParentPath } from '@/components/right-sidebar/services/project-discovery-files'
import { applyRunToolchain } from './run-configuration-toolchain'
import { CURRENT_FILE_CONFIGURATION_ID } from './run-configuration-store'

function usesLocalComposeBridge(
  workspace: ServiceWorkspace,
  configuration: RunConfiguration
): boolean {
  return (
    inferRunConfigurationKind(configuration) === 'docker-compose' &&
    Boolean(configuration.dockerCompose?.file.trim()) &&
    Boolean(getLocalDockerServicesBridge(workspace)) &&
    !configuration.command.trim() &&
    !configuration.dockerCompose?.service
  )
}

async function runManagedComposeAction(
  workspace: ServiceWorkspace,
  configuration: RunConfiguration,
  action: 'restart' | 'stop'
): Promise<void> {
  const key = serviceRunKey(workspace, configuration.id)
  const directory = workspaceRelativeDirectory(configuration.directory) ?? ''
  updateServiceRun(key, { status: 'starting' })
  try {
    await runDockerComposeAction({
      runKey: key,
      workspace,
      configuration,
      directory,
      action,
      launchInTerminal: (command) =>
        launchTerminalCommand({ key, workspace, label: configuration.name, command, directory }),
      onComposeFinished: (exitCode) => updateServiceRun(key, { status: 'finished', exitCode })
    })
  } catch (error) {
    updateServiceRun(key, {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error)
    })
  }
}

export async function rerunServiceConfiguration(
  workspace: ServiceWorkspace,
  configuration: RunConfiguration
): Promise<void> {
  if (usesLocalComposeBridge(workspace, configuration)) {
    await runManagedComposeAction(workspace, configuration, 'restart')
    return
  }
  const key = serviceRunKey(workspace, configuration.id)
  const existing = useServiceRuns.getState()[key]
  if (serviceRunIsActive(existing) && existing) {
    stopServiceRun(existing)
    forgetServiceRun(key)
  }
  await runServiceConfiguration(workspace, configuration)
}

export async function stopDockerComposeConfiguration(
  workspace: ServiceWorkspace,
  configuration: RunConfiguration
): Promise<void> {
  await runManagedComposeAction(workspace, configuration, 'stop')
}

export async function runCurrentFile(
  workspace: ServiceWorkspace,
  activeFile: ActiveEditorFile
): Promise<void> {
  const key = serviceRunKey(workspace, CURRENT_FILE_CONFIGURATION_ID)
  const existing = useServiceRuns.getState()[key]
  if (serviceRunIsActive(existing) && existing) {
    stopServiceRun(existing)
    forgetServiceRun(key)
  }
  updateServiceRun(key, { status: 'starting' })
  try {
    const spec = getCurrentFileExecutionSpec(
      activeFile.relativePath,
      isWindowsWorkspaceTarget(workspace)
    )
    if (!spec) {
      throw new Error(
        translate(
          'ide.services.unsupportedCurrentFile',
          'Open a .java, .js, .ts, or .sh file to run Current File.'
        )
      )
    }
    const command = await applyRunToolchain({
      workspace,
      directory: projectParentPath(activeFile.relativePath.replace(/\\/g, '/')),
      command: spec.command,
      kind: spec.kind,
      entryFile: activeFile.relativePath
    })
    await launchTerminalCommand({
      key,
      workspace,
      label: activeFile.name,
      command,
      directory: ''
    })
  } catch (error) {
    failServiceRun(key, error)
  }
}
