import { useMemo } from 'react'
import {
  getPreparedQuickOpenFiles,
  isCompiledQuickOpenFile,
  prepareQuickOpenFiles
} from '../../../../../shared/quick-open/quick-open-path-search'
import type { QuickOpenResult } from './QuickOpenResults'
import { useQuickOpenActions } from './quick-open-actions'
import {
  isQuickOpenClassSource,
  quickOpenClassName,
  quickOpenFileExtension
} from './quick-open-file-types'
import { rankQuickOpenFilesWithHistory } from './quick-open-history-ranking'

export const QUICK_OPEN_TABS = ['all', 'files', 'classes', 'actions'] as const
export type QuickOpenTab = (typeof QUICK_OPEN_TABS)[number]

export function useQuickOpenSearch({
  files,
  inventory,
  history,
  tab,
  excluded,
  searchQuery,
  query,
  visible,
  absoluteQuery
}: {
  files: readonly string[]
  inventory: readonly string[]
  history: readonly string[]
  tab: QuickOpenTab
  excluded: ReadonlySet<string>
  searchQuery: string
  query: string
  visible: boolean
  absoluteQuery: boolean
}): { extensions: string[]; results: QuickOpenResult[] } {
  const searchesFiles = tab !== 'actions'
  const extensionPaths = inventory.length ? inventory : files
  const extensions = useMemo(
    () => [...new Set(extensionPaths.map(quickOpenFileExtension))].sort(),
    [extensionPaths]
  )
  const indexed = useMemo(() => {
    const eligible = excluded.size
      ? files.filter((path) => !excluded.has(quickOpenFileExtension(path)))
      : files
    return tab === 'classes'
      ? prepareQuickOpenFiles(eligible.filter(isQuickOpenClassSource), quickOpenClassName)
      : getPreparedQuickOpenFiles(eligible)
  }, [excluded, files, tab])
  const filtered = useMemo(() => {
    if (!searchesFiles) {
      return []
    }
    if (absoluteQuery) {
      const path = searchQuery
      return !excluded.has(quickOpenFileExtension(path)) &&
        (tab !== 'classes' || isQuickOpenClassSource(path))
        ? [{ path, score: 0 }]
        : []
    }
    return rankQuickOpenFilesWithHistory(searchQuery, files, history, indexed)
  }, [absoluteQuery, searchQuery, files, history, indexed, excluded, searchesFiles, tab])
  const actions = useQuickOpenActions(
    query,
    visible && (tab === 'actions' || (tab === 'all' && !absoluteQuery && !!query.trim()))
  )
  const fileResults = filtered.map(({ path }) => ({
    id: `file:${path}`,
    kind: 'file' as const,
    path
  }))
  const results: QuickOpenResult[] = [
    ...fileResults.filter(({ path }) => !isCompiledQuickOpenFile(path)),
    ...actions.map((action): QuickOpenResult => ({
      id: `action:${action.id}`,
      kind: 'action',
      action
    })),
    ...fileResults.filter(({ path }) => isCompiledQuickOpenFile(path))
  ]

  return { extensions, results }
}
