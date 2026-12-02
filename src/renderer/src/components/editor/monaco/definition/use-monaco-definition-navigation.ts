import { useLayoutEffect } from 'react'
import type { editor } from 'monaco-editor'
import { monaco } from '@/lib/editor/monaco/monaco-setup'
import {
  installMonacoDefinitionNavigation,
  supportsMonacoDefinitionNavigation
} from './install-monaco-definition-navigation'

export function useMonacoDefinitionNavigation(
  codeEditor: editor.IStandaloneCodeEditor | null,
  fileId: string,
  worktreeId: string | undefined,
  viewStateId: string | undefined,
  language: string,
  enabled: boolean
): void {
  useLayoutEffect(() => {
    if (
      !enabled ||
      !codeEditor ||
      !worktreeId ||
      !viewStateId ||
      !supportsMonacoDefinitionNavigation(language)
    ) {
      return
    }
    const navigation = installMonacoDefinitionNavigation(
      monaco,
      codeEditor,
      fileId,
      worktreeId,
      viewStateId
    )
    return () => navigation?.dispose()
  }, [codeEditor, enabled, fileId, language, viewStateId, worktreeId])
}
