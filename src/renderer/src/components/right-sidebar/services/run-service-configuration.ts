import { create } from 'zustand'
import { useAppStore } from '@/store'
import { joinPath } from '@/lib/path'
import { translate } from '@/i18n/i18n'
import { closeTerminalTab } from '@/components/terminal/tab-lifecycle/terminal-tab-actions'
import { persistAgentLaunchTabOrder } from '@/lib/agent-session/launch/pane/launch-agent-tab-order'
import { createWebRuntimeSessionTerminalOnHost } from '@/runtime/hosted-terminals/creation/web-runtime-terminal-creation'
import { startStoppedWslHostForUserAct } from '@/runtime/hosts/wsl/wsl-host-user-start'
import { ORCA_TERMINAL_COMMAND_FINISHED_EVENT } from '@/lib/terminal/output/terminal-command-finished-event'
import { useRunConfigurationsStore } from '@/components/ide-run-toolbar/run-configuration-store'
import {
  isWindowsWorkspaceTarget,
  resolveConfigurationLaunchCommand
} from '@/components/ide-run-toolbar/run-configuration-launch-command'
import { runDockerComposeAction } from '@/components/ide-run-toolbar/docker-compose-launch'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { collectLeafIds } from '../../../../../shared/workspace-layout/terminal-topology/terminal-pane-layout-tree'
import { makePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import {
  resolveServiceWorkspace,
  statRunDirectory,
  type ServiceWorkspace
} from './service-workspace'
import { inferRunConfigurationKind, type RunConfiguration } from './run-configuration-storage'
import { workspaceRelativeDirectory } from './project-manifests'

type Run = {
  tabId?: string
} & (
  | { status: 'starting' | 'active' | 'closed' | 'opened' }
  | { status: 'finished'; exitCode: number | null }
  | { status: 'failed'; message: string }
)

export const useServiceRuns = create<Record<string, Run>>(() => ({}))

export function updateServiceRun(key: string, run: Run): void {
  useServiceRuns.setState({ [key]: run })
}

export function serviceRunKey(workspace: ServiceWorkspace, configurationId: string): string {
  return JSON.stringify([workspace.key, configurationId])
}

export function serviceRunIsActive(run: Run | undefined): boolean {
  return run?.status === 'starting' || run?.status === 'active'
}

export function forgetServiceRun(key: string): void {
  const runs = { ...useServiceRuns.getState() }
  delete runs[key]
  useServiceRuns.setState(runs, true)
}

function watchRun(key: string, worktreeId: string, tabId: string, initialLeafId?: string): void {
  let leafId = initialLeafId
  let seenTab = false
  let ptyId: string | undefined

  function finish(run: Run): void {
    unsubscribe()
    unsubscribeExit()
    window.removeEventListener(ORCA_TERMINAL_COMMAND_FINISHED_EVENT, onCommandFinished)
    updateServiceRun(key, { ...run, tabId })
  }

  function onCommandFinished(
    event: WindowEventMap[typeof ORCA_TERMINAL_COMMAND_FINISHED_EVENT]
  ): void {
    const { detail } = event
    if (
      detail.worktreeId === worktreeId &&
      detail.tabId === tabId &&
      leafId &&
      detail.paneKey === makePaneKey(tabId, leafId)
    ) {
      finish({ status: 'finished', exitCode: detail.exitCode })
    }
  }

  function observe(state: ReturnType<typeof useAppStore.getState>): void {
    const tab = state.tabsByWorktree[worktreeId]?.find((entry) => entry.id === tabId)
    if (!tab) {
      if (seenTab) {
        finish({ status: 'closed' })
      }
      return
    }
    seenTab = true
    const layout = state.terminalLayoutsByTabId[tabId]
    const leaves = collectLeafIds(layout?.root)
    leafId ??= leaves[0]
    if (leafId && layout && !leaves.includes(leafId)) {
      finish({ status: 'closed' })
      return
    }
    const start = leafId ? state.terminalPaneStartsByPaneKey[makePaneKey(tabId, leafId)] : undefined
    if (start?.status === 'failed') {
      finish({
        status: 'failed',
        message:
          start.reason ?? translate('ide.services.startFailed', 'Could not start the terminal')
      })
      return
    }
    ptyId =
      (leafId && layout?.ptyIdsByLeafId?.[leafId]) ||
      (leaves.length <= 1 ? tab.ptyId || undefined : undefined)
    if (ptyId && useServiceRuns.getState()[key]?.status === 'starting') {
      updateServiceRun(key, { status: 'active', tabId })
    }
  }

  const unsubscribe = useAppStore.subscribe(observe)
  const unsubscribeExit = window.api.pty.onExit((event) => {
    if (event.id === ptyId && !event.ptySourceDisowned && !event.replacedByRestart) {
      finish({ status: 'finished', exitCode: event.code })
    }
  })
  window.addEventListener(ORCA_TERMINAL_COMMAND_FINISHED_EVENT, onCommandFinished)
  observe(useAppStore.getState())
}

export function stopServiceRun(run: Run): void {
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
}): Promise<void> {
  const { key, workspace, label, command, directory } = args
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
      watchRun(key, workspace.worktreeId, outcome.mirroredTabId)
    } else {
      updateServiceRun(key, { status: 'opened' })
    }
    return
  }
  const tabId = createNonSecureContextUuid()
  const leafId = createNonSecureContextUuid()
  state.createTab(workspace.worktreeId, undefined, undefined, {
    id: tabId,
    initialLeafId: leafId,
    startupCwd: cwd,
    pendingStartup: { command, startupCommandDelivery: 'shell-ready' },
    quickCommandLabel: label,
    viewMode: 'terminal'
  })
  updateServiceRun(key, { status: 'starting', tabId })
  watchRun(key, workspace.worktreeId, tabId, leafId)
  state.setActiveTabType('terminal', workspace.worktreeId)
  persistAgentLaunchTabOrder(workspace.worktreeId, tabId)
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

    const command = resolveConfigurationLaunchCommand(
      configuration,
      isWindowsWorkspaceTarget(workspace)
    )
    if (!command) {
      throw new Error(
        translate(
          'ide.services.invalidConfiguration',
          'Enter one shell command and a working directory inside the workspace.'
        )
      )
    }
    await launchTerminalCommand({ key, workspace, label: configuration.name, command, directory })
  } catch (error) {
    updateServiceRun(key, {
      status: 'failed',
      message: error instanceof Error ? error.message : String(error)
    })
  }
}
