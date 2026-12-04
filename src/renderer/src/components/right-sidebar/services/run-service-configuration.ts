import { toast } from 'sonner'
import { create } from 'zustand'
import { useAppStore } from '@/store'
import { joinPath } from '@/lib/path'
import { translate } from '@/i18n/i18n'
import { closeTerminalTab } from '@/components/terminal/tab-lifecycle/terminal-tab-actions'
import { persistAgentLaunchTabOrder } from '@/lib/agent-session/launch/pane/launch-agent-tab-order'
import { createWebRuntimeSessionTerminalOnHost } from '@/runtime/hosted-terminals/creation/web-runtime-terminal-creation'
import { startStoppedWslHostForUserAct } from '@/runtime/hosts/wsl/wsl-host-user-start'
import { useRunConfigurationsStore } from '@/components/ide-run-toolbar/run-configuration-store'
import {
  isWindowsWorkspaceTarget,
  resolveConfigurationLaunchCommand
} from '@/components/ide-run-toolbar/run-configuration-launch-command'
import { runDockerComposeAction } from '@/components/ide-run-toolbar/docker-compose-launch'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { collectLeafIds } from '../../../../../shared/workspace-layout/terminal-topology/terminal-pane-layout-tree'
import {
  resolveServiceWorkspace,
  statRunDirectory,
  type ServiceWorkspace
} from './service-workspace'
import { inferRunConfigurationKind, type RunConfiguration } from './run-configuration-storage'
import { workspaceRelativeDirectory } from './project-manifests'
import { beginProjectRun } from '@/components/ide-run-toolbar/project-run-exclusivity'
import { getProjectRunIdentity } from '@/components/ide-run-toolbar/project-run-identity'
import { applyRunToolchain } from '@/components/ide-run-toolbar/run-configuration-toolchain'
import { readIntelliJRunEnvironment } from '@/components/ide-run-toolbar/intellij-run-environment'
import { watchServiceRunTerminal } from './service-run-terminal-watch'

export type ServiceRun = {
  tabId?: string
} & (
  | { status: 'starting' | 'active' | 'closed' | 'opened' }
  | { status: 'finished'; exitCode: number | null }
  | { status: 'failed'; message: string }
)

export const useServiceRuns = create<Record<string, ServiceRun>>(() => ({}))

export function updateServiceRun(key: string, run: ServiceRun): void {
  useServiceRuns.setState({ [key]: run })
}

export function failServiceRun(key: string, failure: unknown): void {
  const message = (failure instanceof Error ? failure.message : String(failure)).replace(
    /^Error invoking remote method '[^']+': (?:Error: )?/,
    ''
  )
  updateServiceRun(key, { status: 'failed', message })
  toast.error(message)
}

export function serviceRunKey(workspace: ServiceWorkspace, configurationId: string): string {
  return JSON.stringify([workspace.key, configurationId])
}

export function serviceRunIsActive(run: ServiceRun | undefined): boolean {
  return run?.status === 'starting' || run?.status === 'active'
}

export function forgetServiceRun(key: string): void {
  const runs = { ...useServiceRuns.getState() }
  delete runs[key]
  useServiceRuns.setState(runs, true)
}

export function stopServiceRun(run: ServiceRun): void {
  const tabId = run.tabId
  if (!tabId) {
    return
  }
  const layout = useAppStore.getState().terminalLayoutsByTabId[tabId]
  closeTerminalTab(tabId, {
    reason: 'user',
    preserveWorktreeSelection: true,
    captureRecentlyClosed: false,
    skipRunningProcessConfirm: collectLeafIds(layout?.root).length <= 1
  })
}

export async function launchTerminalCommand(args: {
  key: string
  workspace: ServiceWorkspace
  label: string
  command: string
  directory: string
  env?: Record<string, string>
  exclusiveProjectRun?: boolean
}): Promise<boolean> {
  const { key, workspace, label, command, directory, env, exclusiveProjectRun = true } = args
  if (
    !command.trim() ||
    Array.from(command).some((character) => {
      const code = character.charCodeAt(0)
      return code < 32 || code === 127
    })
  ) {
    throw new Error(
      translate(
        'ide.services.invalidConfiguration',
        'Enter one shell command and a working directory inside the workspace.'
      )
    )
  }
  const cwd = joinPath(workspace.path, directory)
  if (!(await startStoppedWslHostForUserAct(workspace.environmentId))) {
    throw new Error(translate('ide.services.hostStartFailed', 'Could not start the workspace host'))
  }
  if (!(await statRunDirectory(workspace, cwd)).isDirectory) {
    throw new Error(translate('ide.services.directoryMissing', 'Working directory is unavailable'))
  }
  const launched = Promise.withResolvers<string | null>()
  const releaseProjectRun = exclusiveProjectRun
    ? await beginProjectRun({
        ...getProjectRunIdentity(workspace),
        runLabel: label,
        stop: async () => {
          const tabId = await launched.promise
          if (tabId) {
            stopServiceRun({ status: 'active', tabId })
          }
        }
      })
    : () => {}
  if (!releaseProjectRun) {
    updateServiceRun(key, { status: 'closed' })
    return false
  }
  let handedToWatcher = false
  try {
    const state = useAppStore.getState()
    if (
      state.activeWorktreeId !== workspace.worktreeId ||
      resolveServiceWorkspace(state, workspace.worktreeId, workspace.path)?.key !== workspace.key
    ) {
      throw new Error(
        translate(
          'ide.services.workspaceChanged',
          'The selected workspace changed. Open it and run again.'
        )
      )
    }
    if (workspace.environmentId) {
      const outcome = await createWebRuntimeSessionTerminalOnHost(
        {
          environmentId: workspace.environmentId,
          worktreeId: workspace.worktreeId,
          command,
          cwd,
          env,
          startupCommandDelivery: 'shell-ready',
          viewMode: 'terminal',
          activate: true,
          selectWorktree: false
        },
        { notifyFailure: false }
      )
      if (outcome.status === 'failed') {
        throw new Error(outcome.message)
      }
      if (outcome.mirroredTabId) {
        updateServiceRun(key, { status: 'starting', tabId: outcome.mirroredTabId })
        watchServiceRunTerminal(
          key,
          workspace.worktreeId,
          outcome.mirroredTabId,
          undefined,
          releaseProjectRun
        )
        launched.resolve(outcome.mirroredTabId)
        handedToWatcher = true
      } else {
        updateServiceRun(key, { status: 'opened' })
      }
      return true
    }
    const tabId = createNonSecureContextUuid()
    const leafId = createNonSecureContextUuid()
    state.createTab(workspace.worktreeId, undefined, undefined, {
      id: tabId,
      initialLeafId: leafId,
      startupCwd: cwd,
      pendingStartup: { command, startupCommandDelivery: 'shell-ready', env },
      quickCommandLabel: label,
      viewMode: 'terminal'
    })
    updateServiceRun(key, { status: 'starting', tabId })
    watchServiceRunTerminal(key, workspace.worktreeId, tabId, leafId, releaseProjectRun)
    launched.resolve(tabId)
    handedToWatcher = true
    state.setActiveTabType('terminal', workspace.worktreeId)
    persistAgentLaunchTabOrder(workspace.worktreeId, tabId)
    return true
  } finally {
    if (!handedToWatcher) {
      launched.resolve(null)
      releaseProjectRun()
    }
  }
}

export async function runServiceConfiguration(
  workspace: ServiceWorkspace,
  configuration: RunConfiguration
): Promise<void> {
  const key = serviceRunKey(workspace, configuration.id)
  if (serviceRunIsActive(useServiceRuns.getState()[key])) {
    return
  }
  useRunConfigurationsStore.getState().recordRecentConfiguration(workspace.key, configuration.id)
  updateServiceRun(key, { status: 'starting' })
  try {
    const directory = workspaceRelativeDirectory(configuration.directory)
    if (directory === null) {
      throw new Error(
        translate(
          'ide.services.invalidConfiguration',
          'Enter one shell command and a working directory inside the workspace.'
        )
      )
    }

    if (configuration.projectFile?.unavailable) {
      throw new Error(configuration.projectFile.unavailable)
    }

    const kind = inferRunConfigurationKind(configuration)
    if (kind === 'docker-compose' && configuration.dockerCompose?.file.trim()) {
      await runDockerComposeAction({
        runKey: key,
        workspace,
        configuration,
        directory,
        action: 'up',
        launchInTerminal: (command) =>
          launchTerminalCommand({ key, workspace, label: configuration.name, command, directory }),
        onComposeFinished: (exitCode) => updateServiceRun(key, { status: 'finished', exitCode })
      })
      return
    }

    const baseCommand = resolveConfigurationLaunchCommand(
      configuration,
      isWindowsWorkspaceTarget(workspace)
    )
    if (!baseCommand) {
      throw new Error(
        translate(
          'ide.services.invalidConfiguration',
          'Enter one shell command and a working directory inside the workspace.'
        )
      )
    }
    const env = await readIntelliJRunEnvironment(workspace, configuration)
    const command = await applyRunToolchain({
      workspace,
      configuration,
      directory,
      command: baseCommand,
      kind,
      env
    })
    await launchTerminalCommand({
      key,
      workspace,
      label: configuration.name,
      command,
      directory,
      env
    })
  } catch (error) {
    failServiceRun(key, error)
  }
}
