import { ipcRenderer } from 'electron'
import type { JavaDefinitionApi } from '../../../shared/editor-language/java-definition-contract'

export const javaDefinitionApi: JavaDefinitionApi = {
  warmup: (worktreeId) => ipcRenderer.invoke('javaDefinition:warmup', worktreeId),
  references: (request) => ipcRenderer.invoke('javaDefinition:references', request),
  resolve: (request) => ipcRenderer.invoke('javaDefinition:resolve', request)
}
