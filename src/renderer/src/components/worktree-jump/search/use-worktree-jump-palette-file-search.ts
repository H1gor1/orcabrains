import { useMemo } from 'react'
import { useRuntimeFileListForWorktree } from '@/components/file-actions/quick-open/quick-open-file-list'
import { useFileListWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import {
  getPreparedQuickOpenFiles,
  rankQuickOpenFiles
} from '../../../../../shared/quick-open/quick-open-path-search'
import { parseQuickOpenQueryTarget } from '../../../../../shared/quick-open/quick-open-query-target'
import type { OpenFile } from '@/store/slices/editor/types/open-file'

const FILE_RESULT_LIMIT = 32

export type WorktreeJumpPaletteFileResult = {
  id: string
  path: string
  worktreeId: string
  worktreePath: string
  query: string
}

export function useWorktreeJumpPaletteFileSearch({
  enabled,
  query,
  worktreeId,
  openFiles
}: {
  enabled: boolean
  query: string
  worktreeId: string | null
  openFiles: readonly OpenFile[]
}) {
  const worktree = useFileListWorktree(worktreeId)
  const fileQuery = parseQuickOpenQueryTarget(query).pathQuery
  const allowFileResults = enabled && fileQuery.length > 0
  const listing = useRuntimeFileListForWorktree({
    enabled: allowFileResults,
    worktreeId,
    query: fileQuery,
    hostFilterWhenCapped: true
  })
  const openPaths = useMemo(
    () =>
      new Set(
        openFiles
          .filter((file) => file.worktreeId === worktreeId)
          .map((file) => file.relativePath.replace(/\\/g, '/'))
      ),
    [openFiles, worktreeId]
  )
  const candidates = useMemo(
    () =>
      getPreparedQuickOpenFiles(listing.files).filter(
        (file) => !openPaths.has(file.path.replace(/\\/g, '/'))
      ),
    [listing.files, openPaths]
  )
  const worktreePath = worktree?.path
  const files = useMemo(() => {
    if (!allowFileResults || !worktreeId || !worktreePath) {
      return []
    }
    return rankQuickOpenFiles(fileQuery, candidates, FILE_RESULT_LIMIT).map((match) => ({
      id: `worktree-file:${worktreeId}:${match.path}`,
      path: match.path,
      worktreeId,
      worktreePath,
      query: query.trim()
    })) satisfies WorktreeJumpPaletteFileResult[]
  }, [allowFileResults, candidates, fileQuery, query, worktreePath, worktreeId])
  return { files, loading: allowFileResults && listing.loading }
}
