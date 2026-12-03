import { useLayoutEffect } from 'react'
import { MarkerSeverity, type editor } from 'monaco-editor'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { acquireEditorFileOperation } from '@/lib/editor/file-operations/editor-file-operation-owner'
import { monaco } from '@/lib/editor/monaco/monaco-setup'
import {
  resolveSourceCopy,
  type WorkspaceResource
} from '@/lib/workspace/ownership/workspace-copy-owner'
import { useAppStore } from '@/store'
import {
  isEditorESLintPath,
  MAX_EDITOR_ESLINT_SOURCE_LENGTH,
  type EditorESLintDiagnostic
} from '../../../../../shared/editor-language/editor-eslint-contract'
import { relativePathInsideRoot } from '../../../../../shared/file-access/cross-platform-path'
import { isWslUncPath } from '../../../../../shared/file-access/wsl-paths'

const OWNER = 'orca-project-eslint'
const trackedModels = new WeakSet<editor.ITextModel>()

function publishESLintMarkers(model: editor.ITextModel, diagnostics: EditorESLintDiagnostic[]) {
  if (!trackedModels.has(model)) {
    trackedModels.add(model)
    const invalidate = model.onDidChangeContent(() =>
      monaco.editor.setModelMarkers(model, OWNER, [])
    )
    model.onWillDispose(() => invalidate.dispose())
  }
  monaco.editor.setModelMarkers(
    model,
    OWNER,
    diagnostics.map((diagnostic) => {
      const start = model.validatePosition({
        lineNumber: diagnostic.line,
        column: diagnostic.column
      })
      const end = model.validatePosition({
        lineNumber: diagnostic.endLine ?? start.lineNumber,
        column: diagnostic.endColumn ?? start.column + 1
      })
      const range = model.validateRange({
        startLineNumber: start.lineNumber,
        startColumn: start.column,
        endLineNumber: end.lineNumber,
        endColumn: end.column
      })
      return {
        ...range,
        severity: diagnostic.severity === 2 ? MarkerSeverity.Error : MarkerSeverity.Warning,
        message: diagnostic.message,
        source: 'ESLint',
        code: diagnostic.ruleId ?? undefined
      }
    })
  )
}

export function useMonacoProjectESLint({
  codeEditor,
  fileId,
  filePath,
  relativePath,
  worktreeId,
  modelUri,
  source,
  editable
}: {
  codeEditor: editor.IStandaloneCodeEditor | null
  fileId: string
  filePath: string
  relativePath: string
  worktreeId?: string
  modelUri: string
  source: WorkspaceResource
  editable: boolean
}): void {
  const t = useTranslate()
  const api = window.api.editorESLint
  const eligible = useAppStore((state) => {
    if (
      !editable ||
      !api ||
      !worktreeId ||
      !isEditorESLintPath(relativePath) ||
      isWslUncPath(filePath)
    ) {
      return false
    }
    const copy = resolveSourceCopy(state, worktreeId, source)
    return (
      copy.kind === 'resolved' && copy.owner.endpoint.kind === 'self' && copy.owner.at === 'local'
    )
  })

  useLayoutEffect(() => {
    if (!eligible || !api || !codeEditor || !worktreeId) {
      return
    }
    let disposed = false
    const running = codeEditor.createContextKey<boolean>('orcaProjectESLintRunning', false)
    const action = codeEditor.addAction({
      id: 'orca.editor.runProjectESLint',
      label: t('editor.eslint.runAction', 'Run Project ESLint'),
      contextMenuGroupId: 'navigation',
      contextMenuOrder: 3,
      precondition: '!orcaProjectESLintRunning',
      run: async () => {
        const model = codeEditor.getModel()
        const file = useAppStore.getState().openFiles.find((entry) => entry.id === fileId)
        if (
          !model ||
          model.uri.toString() !== modelUri ||
          !file ||
          file.mode !== 'edit' ||
          file.readOnly ||
          file.externalSshTargetId ||
          file.terminalArtifactGrantId ||
          file.isUntitled ||
          file.worktreeId !== worktreeId ||
          file.filePath !== filePath ||
          running.get()
        ) {
          return
        }
        if (model.getValueLength() > MAX_EDITOR_ESLINT_SOURCE_LENGTH) {
          toast.info(
            t('editor.eslint.fileTooLarge', 'This file is too large to lint in the editor.')
          )
          return
        }
        const version = model.getVersionId()
        const isCurrent = (): boolean =>
          !disposed &&
          !model.isDisposed() &&
          codeEditor.getModel() === model &&
          model.getVersionId() === version
        running.set(true)
        let progress: ReturnType<typeof toast.loading> | undefined
        const progressDelay = setTimeout(() => {
          progress = toast.loading(t('editor.eslint.running', 'Checking with project ESLint…'))
        }, 200)
        const lintCurrentModel = async (): Promise<void> => {
          const operation = acquireEditorFileOperation(useAppStore.getState, file)
          const { context } = operation
          if (
            context.expectedExecutionHostId !== 'local' ||
            operation.provenance.generation.route.runtimeEnvironmentId !== null ||
            !context.worktreePath ||
            relativePathInsideRoot(context.worktreePath, filePath) !== relativePath
          ) {
            return
          }
          const result = await api.run({ worktreeId, relativePath, text: model.getValue() })
          if (!isCurrent() || result.kind === 'cancelled') {
            return
          }
          operation.assertCurrent()
          if (result.kind === 'skipped') {
            publishESLintMarkers(model, [])
            toast.info(result.message)
            return
          }
          publishESLintMarkers(model, result.diagnostics)
          if (!result.total) {
            toast.success(t('editor.eslint.noIssues', 'ESLint found no issues.'))
          } else if (result.diagnostics.length < result.total) {
            toast.info(
              t('editor.eslint.tooManyIssues', 'Showing the first {{limit}} ESLint diagnostics.', {
                limit: result.diagnostics.length
              })
            )
          }
        }
        await lintCurrentModel()
          .catch((error: unknown) => {
            if (isCurrent()) {
              toast.error(t('editor.eslint.runError', 'Could not run project ESLint.'), {
                description: error instanceof Error ? error.message : undefined
              })
            }
          })
          .finally(() => {
            clearTimeout(progressDelay)
            if (progress !== undefined) {
              toast.dismiss(progress)
            }
            if (!disposed) {
              running.reset()
            }
          })
      }
    })
    return () => {
      disposed = true
      action.dispose()
      running.reset()
    }
  }, [api, codeEditor, eligible, fileId, filePath, modelUri, relativePath, t, worktreeId])
}
