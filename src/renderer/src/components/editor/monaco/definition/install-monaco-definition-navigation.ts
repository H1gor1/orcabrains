import type * as Monaco from 'monaco-editor'
import { useAppStore } from '@/store/index'
import { getEditorModelOwnerKey } from '../../model-lifetime/identity/editor-model-owner'
import { toEditorModelUri } from '../../model-lifetime/identity/editor-model-uri'
import { requestJavaDefinitions, warmJavaDefinitions } from './java-definition-client'
import { createJavaSymbolAndHoverProviders } from './java-symbol-hover-providers'
import { acquireDefinitionProject, readDefinitionFiles } from './monaco-definition-files'
import { openDefinition } from './open-monaco-definition-target'
import {
  buildEditorOriginLocation,
  openSameFileNavigationJump
} from '@/lib/editor/navigation/monaco-navigation-history-controller'
import { MAX_DEFINITION_FILE_LENGTH } from './typescript-definition-protocol'
import { requestTypeScriptDefinitions } from './typescript-definition-worker-client'

const DEFINITION_ACTION = 'editor.action.revealDefinition'
const PEEK_DEFINITION_ACTION = 'editor.action.peekDefinition'
const MAX_PREVIEW_MODELS = 16
let nextProviderId = 0

type Provider = Monaco.languages.DefinitionProvider &
  Monaco.languages.ReferenceProvider & {
    provideDocumentSymbols?: Monaco.languages.DocumentSymbolProvider['provideDocumentSymbols']
    provideHover?: Monaco.languages.HoverProvider['provideHover']
  }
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

  async function lookup(
    model: Monaco.editor.ITextModel,
    position: Monaco.Position,
    token: Monaco.CancellationToken,
    references = false
  ): Promise<Monaco.languages.Location[]> {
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
          ? await requestJavaDefinitions(project, model, position, token, references)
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
      return (references ? definitions : definitions.slice(0, MAX_PREVIEW_MODELS)).map(
        (definition) => {
          const target =
            definition.fileName === project.fileName
              ? model
              : getPreview(
                  definition.fileName,
                  definition.text,
                  language === 'java' ? 'java' : undefined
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
        }
      )
    } catch {
      return []
    }
  }
  const provider: Provider = {
    provideDefinition: (model, position, token) => lookup(model, position, token),
    provideReferences: (model, position, _context, token) => lookup(model, position, token, true),
    ...(language === 'java' ? createJavaSymbolAndHoverProviders(fileId, () => disposed) : {})
  }
  const modelProviders =
    providers.get(sourceModel) ?? new Map<Monaco.editor.ICodeEditor, Provider>()
  modelProviders.set(codeEditor, provider)
  providers.set(sourceModel, modelProviders)

  function selectProvider(model: Monaco.editor.ITextModel): Provider | undefined {
    const owners = providers.get(model)
    const focused = monaco.editor
      .getEditors()
      .find((candidate) => owners?.has(candidate) && candidate.hasWidgetFocus())
    return focused ? owners?.get(focused) : owners?.values().next().value
  }
  const selector = {
    language,
    scheme: sourceModel.uri.scheme,
    pattern: sourceModel.uri.fsPath,
    exclusive: true
  }
  const registration = monaco.languages.registerDefinitionProvider(selector, {
    provideDefinition: (model, position, token) =>
      selectProvider(model)?.provideDefinition(model, position, token)
  })
  const references =
    language === 'java' &&
    monaco.languages.registerReferenceProvider(selector, {
      provideReferences: (model, position, context, token) =>
        selectProvider(model)?.provideReferences(model, position, context, token)
    })
  const documentSymbols =
    language === 'java' &&
    monaco.languages.registerDocumentSymbolProvider(selector, {
      provideDocumentSymbols: (model, token) =>
        selectProvider(model)?.provideDocumentSymbols?.(model, token) ?? []
    })
  const hover =
    language === 'java' &&
    monaco.languages.registerHoverProvider(selector, {
      provideHover: (model, position, token) =>
        selectProvider(model)?.provideHover?.(model, position, token) ?? null
    })
  const alternativeDefinitionCommand = codeEditor.getOption(
    monaco.editor.EditorOption.gotoLocation
  ).alternativeDefinitionCommand
  if (references) {
    codeEditor.updateOptions({
      gotoLocation: { alternativeDefinitionCommand: 'editor.action.referenceSearch.trigger' }
    })
  }
  editorScopes.set(codeEditor, { worktreeId, viewStateId })
  const shortcut = monaco.editor.addKeybindingRule({
    keybinding: monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyB,
    command: DEFINITION_ACTION,
    when: `editorId == '${codeEditor.getId()}' && editorTextFocus && editorHasDefinitionProvider`
  })
  const opener = monaco.editor.registerEditorOpener({
    openCodeEditor(source, resource, location) {
      if (source.getModel() !== sourceModel || !location) {
        return false
      }
      if (resource.toString() === sourceModel.uri.toString()) {
        return openSameFileNavigationJump(source, location)
      }
      const destination = destinations.get(resource.toString())
      const scope = editorScopes.get(source)
      if (!destination || !scope) {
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
        return openDefinition(
          destination,
          scope.worktreeId,
          scope.viewStateId,
          location,
          buildEditorOriginLocation(source)
        )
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
      if (references) {
        references.dispose()
        codeEditor.updateOptions({ gotoLocation: { alternativeDefinitionCommand } })
      }
      if (documentSymbols) {
        documentSymbols.dispose()
      }
      if (hover) {
        hover.dispose()
      }
      modelProviders.delete(codeEditor)
      for (const preview of previews.values()) {
        preview.dispose()
      }
      destinations.clear()
    }
  }
}
