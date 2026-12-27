import { ipcRenderer } from 'electron'
import type { JavaDefinitionApi } from '../../../shared/editor-language/java-definition-contract'

export const javaDefinitionApi: JavaDefinitionApi = {
  warmup: (worktreeId) => ipcRenderer.invoke('javaDefinition:warmup', worktreeId),
  references: (request) => ipcRenderer.invoke('javaDefinition:references', request),
  resolve: (request) => ipcRenderer.invoke('javaDefinition:resolve', request),
  hover: (request) => ipcRenderer.invoke('javaDefinition:hover', request),
  cancelHover: (requestId) => {
    void ipcRenderer.invoke('javaDefinition:cancelHover', requestId).catch(() => {})
  },
  documentSymbols: (request) => ipcRenderer.invoke('javaDefinition:documentSymbols', request)
}
