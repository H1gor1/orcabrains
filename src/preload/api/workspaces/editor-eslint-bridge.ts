import { ipcRenderer } from 'electron'
import type { EditorESLintApi } from '../../../shared/editor-language/editor-eslint-contract'

export const editorESLintApi: EditorESLintApi = {
  run: (request) => ipcRenderer.invoke('editorESLint:run', request)
}
