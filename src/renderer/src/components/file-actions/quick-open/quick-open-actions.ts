import { useMemo } from 'react'
import {
  buildCmdJActionResults,
  rankCmdJMiddleResults,
  type CmdJActionResult
} from '@/components/cmd-j/palette-results'
import {
  buildCmdJQuickActionContext,
  captureCmdJActiveGroupSnapshot
} from '@/components/cmd-j/quick-action-context'
import { getCmdJQuickActions } from '@/components/cmd-j/quick-actions'
import {
  buildPluginNewFileQuickActions,
  buildPluginQuickActions
} from '@/components/cmd-j/plugin-quick-actions'
import { runWorktreeDelete } from '@/components/sidebar/workspace-actions/deletion/delete-worktree-flow'
import { useTranslate } from '@/i18n/use-translate'
import { openWorkspaceBrowserTab } from '@/lib/browser/workspace/workspace-browser-tab-open'
import { namedHostForOwnerRef } from '@/lib/workspace/ownership/resolve-owner'
import { useAppStore } from '@/store'
import { usePluginCommands } from '@/store/plugins/catalog/plugin-contribution-catalog'
import { usePluginNewFiles } from '@/store/plugins/file-creation/plugin-new-files'
import { selectFloatingWorkspaceShortcutsActive } from '@/store/slices/keybindings/floating-workspace-shortcuts-selector'
import { findGroupAndWorktree } from '@/store/slices/tabs/tab-group-state'
import { getWorktreeOnHostFromState } from '@/store/workspaces/selection/worktree-on-host-selector'

export function buildQuickOpenActionContext() {
  const state = useAppStore.getState()
  const { activeWorktreeId } = state
  return buildCmdJQuickActionContext({
    state,
    activeGroupSnapshot: captureCmdJActiveGroupSnapshot(state, activeWorktreeId),
    openNewBrowserTab: state.openNewBrowserTabInActiveWorkspace,
    openNewMarkdownFile: state.openNewMarkdownInActiveWorkspace,
    openNewTerminalTab: state.openNewTerminalTabInActiveWorkspace,
    openBrowserUrl: async (groupId, url) => {
      const groupOwner = findGroupAndWorktree(useAppStore.getState().groupsByWorktree, groupId)
      if (groupOwner) {
        await openWorkspaceBrowserTab({
          workspaceId: groupOwner.worktreeId,
          targetGroupId: groupId,
          url,
          intent: { kind: 'url' }
        })
      }
    },
    openCreateWorkspace: () =>
      queueMicrotask(() =>
        state.openModal('new-workspace-composer', { telemetrySource: 'command_palette' })
      ),
    deleteActiveWorkspace: () => {
      if (!activeWorktreeId) {
        return
      }
      const target = getWorktreeOnHostFromState(
        state,
        activeWorktreeId,
        namedHostForOwnerRef(state, { workspaceId: activeWorktreeId }) ?? undefined
      )
      if (target) {
        queueMicrotask(() =>
          runWorktreeDelete(target.id, {
            expectedHostId: target.hostId,
            expectedInstanceId: target.instanceId
          })
        )
      }
    },
    openAddQuickCommand: () => {
      state.openSettingsTarget({
        pane: 'quick-commands',
        repoId: null,
        intent: 'add-quick-command'
      })
      state.openSettingsPage()
    }
  })
}

export function useQuickOpenActions(query: string, enabled: boolean): CmdJActionResult[] {
  const t = useTranslate()
  const pluginCommands = usePluginCommands()
  const pluginNewFiles = usePluginNewFiles()
  const floatingShortcutsActive = useAppStore(selectFloatingWorkspaceShortcutsActive)
  const actions = useMemo(
    () =>
      buildCmdJActionResults([
        ...getCmdJQuickActions(),
        ...buildPluginNewFileQuickActions(pluginNewFiles, t),
        ...buildPluginQuickActions(pluginCommands, floatingShortcutsActive, t)
      ]),
    [floatingShortcutsActive, pluginCommands, pluginNewFiles, t]
  )
  if (!enabled) {
    return []
  }
  const context = buildQuickOpenActionContext()
  const available = actions.filter((action) => action.isAvailable(context).available)
  return query.trim()
    ? rankCmdJMiddleResults({ query, actionResults: available, settingsResults: [] }).filter(
        (result) => result.kind === 'action'
      )
    : available
}
