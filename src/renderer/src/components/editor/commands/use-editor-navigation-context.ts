import { useEffect, type RefObject } from 'react'
import type { editor } from 'monaco-editor'
import { registerNavigationModelContext } from '@/lib/editor/navigation/navigation-model-context'
import {
  installMonacoDiffHistoryBindings,
  registerDiffNavigationContexts
} from './editor-navigation-shortcuts'

export function useMonacoNavigationContext(
  mountedEditor: editor.IStandaloneCodeEditor | null,
  modelUri: string,
  worktreeId: string | undefined,
  filePath: string,
  relativePath: string
): void {
  useEffect(() => {
    if (!mountedEditor || !worktreeId) {
      return
    }
    const registerCurrent = (): (() => void) => {
      const model = mountedEditor.getModel()
      return model
        ? registerNavigationModelContext(model.uri.toString(), {
            worktreeId,
            filePath,
            relativePath
          })
        : () => {}
    }
    let unregister = registerCurrent()
    const modelSub = mountedEditor.onDidChangeModel(() => {
      unregister()
      unregister = registerCurrent()
    })
    return () => {
      modelSub.dispose()
      unregister()
    }
  }, [mountedEditor, modelUri, worktreeId, filePath, relativePath])
}

export function useDiffNavigationContext(
  diffEditorRef: RefObject<editor.IStandaloneDiffEditor | null>,
  modifiedEditor: editor.ICodeEditor | null,
  worktreeId: string | undefined,
  filePath: string,
  relativePath: string,
  modelKey: string,
  modelOwnerKey: string | undefined
): void {
  useEffect(() => {
    const diffEditor = diffEditorRef.current
    if (!diffEditor || !modifiedEditor) {
      return
    }
    const cleanupBindings = installMonacoDiffHistoryBindings(diffEditor)
    const cleanupContexts = worktreeId
      ? registerDiffNavigationContexts(diffEditor, { worktreeId, filePath, relativePath })
      : () => {}
    return () => {
      cleanupContexts()
      cleanupBindings()
    }
  }, [diffEditorRef, modifiedEditor, worktreeId, filePath, relativePath, modelKey, modelOwnerKey])
}
