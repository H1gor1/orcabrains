import { toast } from 'sonner'
import { openQuickOpenFile } from '@/components/file-actions/quick-open/quick-open-file-navigation'
import { useAppStore } from '@/store/index'
import { parseQuickOpenQueryTarget } from '../../../../../shared/quick-open/quick-open-query-target'
import type { WorktreeJumpPaletteFileResult } from './use-worktree-jump-palette-file-search'

export function selectWorktreeFileResult(
  result: WorktreeJumpPaletteFileResult,
  liveQuery: string,
  dismissForSelection: () => void
): void {
  const { path, worktreeId, worktreePath, query } = result
  if (useAppStore.getState().activeWorktreeId !== worktreeId || liveQuery.trim() !== query) {
    return
  }
  dismissForSelection()
  void openQuickOpenFile(
    path,
    worktreeId,
    worktreePath,
    parseQuickOpenQueryTarget(query),
    query
  ).catch((error: unknown) => toast.error(error instanceof Error ? error.message : String(error)))
}
