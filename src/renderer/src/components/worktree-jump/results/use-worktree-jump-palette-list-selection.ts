import { useEffect, useMemo, type RefObject } from 'react'
import { getWorktreePaletteSelectionItemIds } from '@/lib/workspace/search/worktrees/worktree-palette-create-action'
import { buildPaletteListEntryRenderKeys } from '@/components/cmd-j/palette-list-entry-render-keys'
import type { PaletteListEntry, PaletteItem } from '../worktree-jump-palette-model'

export function useWorktreeJumpPaletteListSelection(
  listEntries: PaletteListEntry[],
  defaultSelectionStart: number,
  autoSelectedItemIdRef: RefObject<string | null>
) {
  const selectableItems = useMemo<PaletteItem[]>(
    () =>
      listEntries.filter(
        (entry): entry is PaletteItem =>
          entry.type !== 'section-header' &&
          entry.type !== 'hint' &&
          entry.type !== 'create-worktree'
      ),
    [listEntries]
  )
  const listEntryRenderKeys = useMemo(
    () => buildPaletteListEntryRenderKeys(listEntries.map((entry) => entry.id)),
    [listEntries]
  )
  const selectionItemIds = useMemo(
    () => getWorktreePaletteSelectionItemIds(listEntries, listEntryRenderKeys),
    [listEntries, listEntryRenderKeys]
  )
  const defaultSelectionItemId = useMemo(
    () =>
      defaultSelectionStart > 0
        ? (getWorktreePaletteSelectionItemIds(
            listEntries.slice(defaultSelectionStart),
            listEntryRenderKeys.slice(defaultSelectionStart)
          )[0] ?? null)
        : null,
    [defaultSelectionStart, listEntries, listEntryRenderKeys]
  )
  useEffect(() => {
    autoSelectedItemIdRef.current = defaultSelectionItemId ?? selectionItemIds[0] ?? null
  }, [autoSelectedItemIdRef, defaultSelectionItemId, selectionItemIds])
  return {
    listEntries,
    listEntryRenderKeys,
    selectableItems,
    selectionItemIds,
    defaultSelectionItemId
  }
}
