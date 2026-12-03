import { activateWorkspaceTabPaletteResult } from '@/lib/workspace/search/tabs/workspace-tab-palette-activation'
import type { WorkspaceTabPaletteSearchResult } from '@/lib/workspace/search/tabs/workspace-tab-palette-results'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'

export function selectWorkspaceTabResult(
  result: WorkspaceTabPaletteSearchResult,
  dismissForSelection: () => void
): void {
  const activation = activateWorkspaceTabPaletteResult(result)
  if (activation.status === 'blocked') {
    return
  }
  if (activation.status === 'failed') {
    toast.error(
      activation.reason === 'missing-worktree'
        ? translate('auto.components.WorktreeJumpPalette.2c38630a01', 'Workspace no longer exists')
        : translate(
            'auto.components.WorktreeJumpPalette.workspaceTabMissing',
            'Tab no longer exists'
          )
    )
    return
  }
  dismissForSelection()
}
