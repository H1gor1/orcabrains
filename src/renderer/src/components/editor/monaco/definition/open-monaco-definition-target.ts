import type * as Monaco from 'monaco-editor'
import { useAppStore } from '@/store/index'
import { captureLinkOpenIntent } from '@/lib/links/placement/link-open-intent'
import { scheduleEditorLineReveal } from '@/store/slices/editor/focus/editor-focus-reveal'
import { detectLanguage } from '../../../../../../shared/editor-language/editor-language-detect'
import {
  beginCrossFileRestore,
  clearPendingNavigationRestore,
  recordNavigationHistoryJump
} from '@/lib/editor/navigation/monaco-navigation-history-controller'
import type { EditorNavigationLocation } from '@/lib/editor/navigation/navigation-history'
import {
  type acquireDefinitionProject,
  findOpenDefinitionFile,
  resolveDefinitionFile
} from './monaco-definition-files'

export function openDefinition(
  {
    fileName,
    project
  }: { fileName: string; project: NonNullable<ReturnType<typeof acquireDefinitionProject>> },
  worktreeId: string,
  viewStateId: string,
  location: Monaco.IPosition | Monaco.IRange,
  origin: EditorNavigationLocation | null = null
): boolean {
  const target = resolveDefinitionFile(project, fileName)
  const state = useAppStore.getState()
  const intent = captureLinkOpenIntent(state, worktreeId, viewStateId, {
    explicitSourceGroup: true
  })
  if (
    !target ||
    !intent ||
    project.operation.file.worktreeId !== worktreeId ||
    state.activeWorktreeId !== worktreeId
  ) {
    return false
  }
  const { filePath, relativePath, operation } = target
  const existing = findOpenDefinitionFile(filePath, operation)
  const path = existing?.filePath ?? filePath
  const runtimeEnvironmentId = operation.provenance.generation.route.runtimeEnvironmentId
  const line = 'lineNumber' in location ? location.lineNumber : location.startLineNumber
  const column = 'column' in location ? location.column : location.startColumn
  const targetRelativePath = existing?.relativePath ?? relativePath
  let restoreScope: ReturnType<typeof beginCrossFileRestore> | null = null
  const opened =
    state.openFileForLink(
      {
        filePath: path,
        relativePath: targetRelativePath,
        worktreeId,
        runtimeEnvironmentId,
        language: detectLanguage(path),
        mode: 'edit',
        readOnly: existing?.readOnly,
        operationProvenance: operation.provenance
      },
      { preview: false },
      intent,
      (shown) => {
        if (!shown) {
          if (restoreScope) {
            clearPendingNavigationRestore(restoreScope)
          }
          return
        }
        scheduleEditorLineReveal(useAppStore.getState, path, line, column, shown.fileId, {
          viewStateId: shown.viewStateId,
          onApplied: () => {
            if (restoreScope) {
              clearPendingNavigationRestore(restoreScope)
            }
          },
          canApply: () => {
            const live = useAppStore.getState()
            return (
              live.activeWorktreeId === worktreeId &&
              live.groupsByWorktree[worktreeId]?.some(
                (group) => group.activeTabId === shown.viewStateId
              ) === true
            )
          }
        })
      }
    ) !== null
  if (opened) {
    recordNavigationHistoryJump(origin, {
      worktreeId,
      filePath: path,
      relativePath: targetRelativePath,
      runtimeEnvironmentId: runtimeEnvironmentId ?? null,
      line,
      column,
      mode: 'edit'
    })
    restoreScope = beginCrossFileRestore(worktreeId, path)
  }
  return opened
}
