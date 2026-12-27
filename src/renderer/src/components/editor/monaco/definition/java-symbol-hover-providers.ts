import type * as Monaco from 'monaco-editor'
import { requestJavaDocumentSymbols, requestJavaHover } from './java-definition-client'
import { acquireDefinitionProject } from './monaco-definition-files'
import { MAX_DEFINITION_FILE_LENGTH } from './typescript-definition-protocol'

export function createJavaSymbolAndHoverProviders(
  fileId: string,
  isDisposed: () => boolean
): {
  provideDocumentSymbols: Monaco.languages.DocumentSymbolProvider['provideDocumentSymbols']
  provideHover: Monaco.languages.HoverProvider['provideHover']
} {
  return {
    provideDocumentSymbols: async (model, token) => {
      if (model.getValueLength() > MAX_DEFINITION_FILE_LENGTH) {
        return []
      }
      try {
        const project = acquireDefinitionProject(fileId, model)
        if (!project) {
          return []
        }
        const sourceVersion = model.getVersionId()
        const symbols = await requestJavaDocumentSymbols(project, model, token)
        if (
          isDisposed() ||
          model.isDisposed() ||
          model.getVersionId() !== sourceVersion ||
          token.isCancellationRequested
        ) {
          return []
        }
        project.operation.assertCurrent()
        return symbols
      } catch {
        return []
      }
    },
    provideHover: async (model, position, token) => {
      if (model.getValueLength() > MAX_DEFINITION_FILE_LENGTH) {
        return null
      }
      try {
        const project = acquireDefinitionProject(fileId, model)
        if (!project) {
          return null
        }
        const sourceVersion = model.getVersionId()
        const hover = await requestJavaHover(project, model, position, token)
        if (
          !hover ||
          isDisposed() ||
          model.isDisposed() ||
          model.getVersionId() !== sourceVersion ||
          token.isCancellationRequested
        ) {
          return null
        }
        project.operation.assertCurrent()
        return hover
      } catch {
        return null
      }
    }
  }
}
