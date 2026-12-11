import {
  getPreparedQuickOpenFiles,
  isCompiledQuickOpenFile,
  rankQuickOpenFiles,
  QUICK_OPEN_RESULT_LIMIT,
  type QuickOpenIndexedFile
} from '../../../../../shared/quick-open/quick-open-path-search'

// One listing serves every keystroke; rebuilding its membership set per query scanned it all again.
const availablePaths = new WeakMap<
  readonly QuickOpenIndexedFile[],
  ReadonlyMap<string, QuickOpenIndexedFile>
>()

export function rankQuickOpenFilesWithHistory(
  query: string,
  files: readonly string[],
  history: readonly string[],
  indexed = getPreparedQuickOpenFiles(files)
): { path: string; score: number }[] {
  let available = availablePaths.get(indexed)
  if (!available) {
    available = new Map(indexed.map((file) => [file.path, file]))
    availablePaths.set(indexed, available)
  }
  const eligibleHistory = history
    .map((path) => available.get(path))
    .filter((file) => file !== undefined)
  const recent = rankQuickOpenFiles(query, eligibleHistory, eligibleHistory.length)
  const recency = new Map(history.map((path, index) => [path, index]))
  recent.sort((a, b) => (recency.get(a.path) ?? 0) - (recency.get(b.path) ?? 0))
  const recentPaths = new Set(recent.map((item) => item.path))
  return [
    ...recent,
    ...rankQuickOpenFiles(query, indexed).filter((item) => !recentPaths.has(item.path))
  ]
    .sort(
      (a, b) => Number(isCompiledQuickOpenFile(a.path)) - Number(isCompiledQuickOpenFile(b.path))
    )
    .slice(0, QUICK_OPEN_RESULT_LIMIT)
}
