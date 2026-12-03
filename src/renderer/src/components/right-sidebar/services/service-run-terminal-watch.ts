import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'
import { ORCA_TERMINAL_COMMAND_FINISHED_EVENT } from '@/lib/terminal/output/terminal-command-finished-event'
import { collectLeafIds } from '../../../../../shared/workspace-layout/terminal-topology/terminal-pane-layout-tree'
import { makePaneKey } from '../../../../../shared/workspace-layout/stable-pane-id'
import { updateServiceRun, useServiceRuns, type ServiceRun } from './run-service-configuration'

export function watchServiceRunTerminal(
  key: string,
  worktreeId: string,
  tabId: string,
  initialLeafId: string | undefined,
  releaseProjectRun: () => void
): void {
  let leafId = initialLeafId
  let seenTab = false
  let ptyId: string | undefined

  function finish(run: ServiceRun): void {
    unsubscribe()
    unsubscribeExit()
    window.removeEventListener(ORCA_TERMINAL_COMMAND_FINISHED_EVENT, onCommandFinished)
    if (useServiceRuns.getState()[key]?.tabId === tabId) {
      updateServiceRun(key, { ...run, tabId })
    }
    releaseProjectRun()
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
      if (seenTab && !ptyId) {
        finish({ status: 'closed' })
      }
      return
    }
    seenTab = true
    const layout = state.terminalLayoutsByTabId[tabId]
    const leaves = collectLeafIds(layout?.root)
    leafId ??= leaves[0]
    if (leafId && layout && !leaves.includes(leafId)) {
      if (!ptyId) {
        finish({ status: 'closed' })
      }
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
      (leaves.length <= 1 ? tab.ptyId : undefined) ||
      ptyId
    const current = useServiceRuns.getState()[key]
    if (ptyId && current?.tabId === tabId && current.status === 'starting') {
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
