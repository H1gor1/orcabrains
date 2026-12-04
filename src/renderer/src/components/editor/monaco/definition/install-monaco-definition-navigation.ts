import type * as Monaco from 'monaco-editor'
import { useAppStore } from '@/store/index'
import { captureLinkOpenIntent } from '@/lib/links/placement/link-open-intent'
import { scheduleEditorLineReveal } from '@/store/slices/editor/focus/editor-focus-reveal'
import { detectLanguage } from '../../../../../../shared/editor-language/editor-language-detect'
import { getEditorModelOwnerKey } from '../../model-lifetime/identity/editor-model-owner'
import { toEditorModelUri } from '../../model-lifetime/identity/editor-model-uri'
import { requestJavaDefinitions, warmJavaDefinitions } from './java-definition-client'
import {
  acquireDefinitionProject,
  findOpenDefinitionFile,
  readDefinitionFiles,
  resolveDefinitionFile
} from './monaco-definition-files'
import { MAX_DEFINITION_FILE_LENGTH } from './typescript-definition-protocol'
import { requestTypeScriptDefinitions } from './typescript-definition-worker-client'

const DEFINITION_ACTION = 'editor.action.revealDefinition'
const PEEK_DEFINITION_ACTION = 'editor.action.peekDefinition'
const MAX_PREVIEW_MODELS = 16
let nextProviderId = 0

type Provider = Monaco.languages.DefinitionProvider
const providers = new WeakMap<Monaco.editor.ITextModel, Map<Monaco.editor.ICodeEditor, Provider>>()
const editorScopes = new WeakMap<
  Monaco.editor.ICodeEditor,
  {
    worktreeId: string
    viewStateId: string
  }
>()

export function supportsMonacoDefinitionNavigation(language: string | undefined): boolean {
  return (
    language === 'typescript' ||
    language === 'javascript' ||
    (language === 'java' && Boolean(window.api.javaDefinition))
  )
}

export function installMonacoDefinitionNavigation(
  monaco: typeof Monaco,
  codeEditor: Monaco.editor.IStandaloneCodeEditor,
  fileId: string,
  worktreeId: string,
  viewStateId: string
): Monaco.IDisposable | undefined {
  const sourceModel = codeEditor.getModel()
  const language = sourceModel?.getLanguageId()
  if (!sourceModel || !language || !supportsMonacoDefinitionNavigation(language)) {
    return undefined
  }
  const providerId = String(++nextProviderId)
  const previews = new Map<string, Monaco.editor.ITextModel>()
  const destinations = new Map<
    string,
    {
      fileName: string
      librarySource?: true
      project: NonNullable<ReturnType<typeof acquireDefinitionProject>>
      sourceVersion: number
    }
  >()
  if (language === 'java') {
    try {
      warmJavaDefinitions(acquireDefinitionProject(fileId, sourceModel))
    } catch {
      // The workspace may still be opening. The first lookup can start the server.
    }
  }
  let disposed = false
  const getPreview = (
    fileName: string,
    text: string,
    languageId?: string
  ): Monaco.editor.ITextModel => {
    const cached = previews.get(fileName)
    if (cached) {
      if (cached.getValue() !== text) {
        cached.setValue(text)
      }
      previews.delete(fileName)
      previews.set(fileName, cached)
      return cached
    }
    if (previews.size >= MAX_PREVIEW_MODELS) {
      const oldest = previews.keys().next().value
      if (oldest !== undefined) {
        const model = previews.get(oldest)
        if (model) {
          destinations.delete(model.uri.toString())
          model.dispose()
        }
        previews.delete(oldest)
      }
    }
    // Keep Peek's snapshot separate from Orca's editable model and its undo history.
    const uri = monaco.Uri.from({
      scheme: 'orca-definition',
      authority: providerId,
      path: fileName
    })
    const preview = monaco.editor.createModel(text, languageId ?? 'plaintext', uri)
    previews.set(fileName, preview)
    return preview
  }

  const provider: Provider = {
    async provideDefinition(model, position, token) {
      if (model.getValueLength() > MAX_DEFINITION_FILE_LENGTH) {
        return []
      }
      try {
        const project = acquireDefinitionProject(fileId, model)
        if (!project) {
          return []
        }
        const sourceVersion = model.getVersionId()
        const current = (): boolean =>
          !disposed && !model.isDisposed() && model.getVersionId() === sourceVersion
        const definitions =
          language === 'java'
            ? await requestJavaDefinitions(project, model, position, token)
            : await requestTypeScriptDefinitions(
                {
                  fileName: project.fileName,
                  text: model.getValue(),
                  offset: model.getOffsetAt(position),
                  caseSensitive: project.caseSensitive
                },
                (paths, isCurrent) =>
                  readDefinitionFiles(
                    project,
                    paths,
                    (file) =>
                      monaco.editor.getModel(
                        monaco.Uri.parse(
                          toEditorModelUri(
                            file.filePath,
                            getEditorModelOwnerKey(file, useAppStore.getState())
                          )
                        )
                      ),
                    () => isCurrent() && current()
                  ),
                token
              )
        if (!current() || token.isCancellationRequested) {
          return []
        }
        project.operation.assertCurrent()
        return definitions.slice(0, MAX_PREVIEW_MODELS).map((definition) => {
          const target =
            definition.fileName === project.fileName
              ? model
              : getPreview(
                  definition.fileName,
                  definition.text,
                  definition.librarySource ? 'java' : undefined
                )
          if (target !== model) {
            destinations.set(target.uri.toString(), {
              fileName: definition.fileName,
              librarySource: definition.librarySource,
              project,
              sourceVersion
            })
          }
          return { uri: target.uri, range: definition.range }
        })
      } catch {
        return []
      }
    }
  }
  const modelProviders =
    providers.get(sourceModel) ?? new Map<Monaco.editor.ICodeEditor, Provider>()
  modelProviders.set(codeEditor, provider)
  providers.set(sourceModel, modelProviders)
  const registration = monaco.languages.registerDefinitionProvider(
    { language, scheme: sourceModel.uri.scheme, pattern: sourceModel.uri.fsPath, exclusive: true },
    {
      provideDefinition(model, position, token) {
        const owners = providers.get(model)
        const focused = monaco.editor
          .getEditors()
          .find((candidate) => owners?.has(candidate) && candidate.hasWidgetFocus())
        const selected = focused ? owners?.get(focused) : owners?.values().next().value
        return selected?.provideDefinition(model, position, token)
      }
    }
  )
  editorScopes.set(codeEditor, { worktreeId, viewStateId })
  const shortcut = monaco.editor.addKeybindingRule({
    keybinding: monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyB,
    command: DEFINITION_ACTION,
    when: `editorId == '${codeEditor.getId()}' && editorTextFocus && editorHasDefinitionProvider`
  })
  const opener = monaco.editor.registerEditorOpener({
    openCodeEditor(source, resource, location) {
      const destination = destinations.get(resource.toString())
      const scope = editorScopes.get(source)
      if (!destination || !location || !scope || source.getModel() !== sourceModel) {
        return false
      }
      if (sourceModel.getVersionId() !== destination.sourceVersion) {
        return false
      }
      try {
        if (destination.librarySource) {
          destination.project.operation.assertCurrent()
          source.trigger('orca', PEEK_DEFINITION_ACTION, undefined)
          return true
        }
        return openDefinition(destination, scope.worktreeId, scope.viewStateId, location)
      } catch {
        return false
      }
    }
  })
  return {
    dispose() {
      disposed = true
      opener.dispose()
      editorScopes.delete(codeEditor)
      shortcut.dispose()
      registration.dispose()
      modelProviders.delete(codeEditor)
      for (const preview of previews.values()) {
        preview.dispose()
      }
      destinations.clear()
    }
  }
}

function openDefinition(
  {
    fileName,
    project
  }: { fileName: string; project: NonNullable<ReturnType<typeof acquireDefinitionProject>> },
  worktreeId: string,
  viewStateId: string,
  location: Monaco.IPosition | Monaco.IRange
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
  return (
    state.openFileForLink(
      {
        filePath: path,
        relativePath: existing?.relativePath ?? relativePath,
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
        if (shown) {
          scheduleEditorLineReveal(useAppStore.getState, path, line, column, shown.fileId, {
            viewStateId: shown.viewStateId,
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
      }
    ) !== null
  )
}
