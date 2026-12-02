import { ipcRenderer } from 'electron'
import type { JavaDebugApi } from '../../../shared/ide-debug/java-debug-contract'

export const javaDebugApi: JavaDebugApi = {
  start: (args) => ipcRenderer.invoke('javaDebug:start', args),
  read: (worktreeId) => ipcRenderer.invoke('javaDebug:read', worktreeId),
  command: (worktreeId, command) => ipcRenderer.invoke('javaDebug:command', worktreeId, command)
}
