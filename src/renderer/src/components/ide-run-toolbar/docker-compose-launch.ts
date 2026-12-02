import { translate } from '@/i18n/i18n'
import { useIdeBottomDockStore } from '@/components/ide-bottom-dock/ide-bottom-dock-state'
import type { RunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import {
  getLocalDockerServicesBridge,
  isWindowsWorkspaceTarget,
  resolveConfigurationLaunchCommand
} from './run-configuration-launch-command'
import {
  refreshWorkspaceComposeStacks,
  resolveComposeTargets,
  useDockerComposeStore
} from './docker-compose-state'

export async function runDockerComposeAction(args: {
  runKey: string
  workspace: ServiceWorkspace
  configuration: RunConfiguration
  directory: string
  action: 'up' | 'restart' | 'stop'
  launchInTerminal: (command: string) => Promise<void>
  onComposeFinished: (exitCode: number | null) => void
}): Promise<void> {
  const {
    runKey,
    workspace,
    configuration,
    directory,
    action,
    launchInTerminal,
    onComposeFinished
  } = args
  const composeFile = configuration.dockerCompose?.file.trim()
  if (!composeFile) {
    throw new Error(
      translate(
        'ide.toolbar.invalidComposeFile',
        'Enter a workspace-relative Docker Compose file path.'
      )
    )
  }

  const { cwd, configFilePath, project } = resolveComposeTargets(
    workspace,
    configuration,
    directory
  )
  useIdeBottomDockStore.getState().openTab('services')

  const dockerServices = getLocalDockerServicesBridge(workspace)
  if (dockerServices && !configuration.command.trim() && !configuration.dockerCompose?.service) {
    const result = await dockerServices.runAction({
      kind: 'compose',
      worktreeId: workspace.worktreeId,
      worktreePath: workspace.path,
      action,
      project,
      configFiles: [configFilePath],
      workingDir: cwd
    })
    window.dispatchEvent(
      new CustomEvent('orca:docker-services:focus-stack', {
        detail: {
          workspaceKey: workspace.key,
          worktreeId: workspace.worktreeId,
          project,
          file: configFilePath,
          command: result.command,
          output: result.output
        }
      })
    )
    useDockerComposeStore.getState().setManagedRunning(runKey, result.ok && action !== 'stop')
    void refreshWorkspaceComposeStacks(workspace)
    if (!result.ok) {
      throw new Error(result.error || result.output || 'Docker Compose failed')
    }
    onComposeFinished(result.exitCode ?? 0)
    return
  }

  if (action === 'stop') {
    useDockerComposeStore.getState().setManagedRunning(runKey, false)
    onComposeFinished(0)
    return
  }

  const command = resolveConfigurationLaunchCommand(
    configuration,
    isWindowsWorkspaceTarget(workspace)
  )
  await launchInTerminal(command)
  window.dispatchEvent(
    new CustomEvent('orca:docker-services:focus-stack', {
      detail: {
        workspaceKey: workspace.key,
        worktreeId: workspace.worktreeId,
        project,
        file: configFilePath,
        command,
        output: ''
      }
    })
  )
}
