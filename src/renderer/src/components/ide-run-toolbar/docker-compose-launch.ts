import { translate } from '@/i18n/i18n'
import { useIdeBottomDockStore } from '@/components/ide-bottom-dock/ide-bottom-dock-state'
import type { RunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import { beginProjectRun } from './project-run-exclusivity'
import { getProjectRunIdentity } from './project-run-identity'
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

type ManagedRun = { release: () => void; pending?: Promise<unknown> }

const managedRuns = new Map<string, ManagedRun>()

export async function runDockerComposeAction(args: {
  runKey: string
  workspace: ServiceWorkspace
  configuration: RunConfiguration
  directory: string
  action: 'up' | 'restart' | 'stop'
  launchInTerminal: (command: string) => Promise<boolean>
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
    const target = { worktreeId: workspace.worktreeId, worktreePath: workspace.path }
    const runAction = async (operation: typeof action) => {
      const result = await dockerServices.runAction({
        kind: 'compose',
        ...target,
        action: operation,
        project,
        configFiles: [configFilePath],
        workingDir: cwd
      })
      void refreshWorkspaceComposeStacks(workspace)
      if (!result.ok) {
        throw new Error(result.error || result.output || 'Docker Compose failed')
      }
      useDockerComposeStore.getState().setManagedRunning(runKey, operation !== 'stop')
      return result
    }
    let managed = managedRuns.get(runKey)
    if (action !== 'stop' && !managed) {
      const release = await beginProjectRun({
        ...getProjectRunIdentity(workspace),
        runLabel: configuration.name,
        isActive: async () => {
          if (!managed || managed.pending) {
            return true
          }
          const snapshot = await dockerServices.inspect(target)
          const active =
            !snapshot.available ||
            snapshot.composeStacks.some(
              (stack) => stack.project === project && stack.runningCount > 0
            )
          if (!active) {
            managedRuns.delete(runKey)
            useDockerComposeStore.getState().setManagedRunning(runKey, false)
          }
          return active
        },
        stop: async () => {
          await managed?.pending?.catch(() => {})
          await runAction('stop')
          managed?.release()
          managedRuns.delete(runKey)
        }
      })
      if (!release) {
        onComposeFinished(null)
        return
      }
      managed = { release }
      managedRuns.set(runKey, managed)
    }
    const operation = runAction(action)
    if (managed) {
      managed.pending = operation
    }
    const result = await operation.finally(() => {
      if (managed?.pending === operation) {
        delete managed.pending
      }
    })
    if (action === 'stop') {
      managed?.release()
      managedRuns.delete(runKey)
    }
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
  if (!(await launchInTerminal(command))) {
    return
  }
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
