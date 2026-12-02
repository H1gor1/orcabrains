import { ipcRenderer } from 'electron'
import type { JavaDefinitionApi } from '../../../shared/editor-language/java-definition-contract'

export const javaDefinitionApi: JavaDefinitionApi = {
  resolve: (request) => ipcRenderer.invoke('javaDefinition:resolve', request)
}
