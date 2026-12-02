import { ipcRenderer } from 'electron'
import type { NodeDebugApi } from '../../../shared/ide-debug/node-debug-contract'

export const nodeDebugApi: NodeDebugApi = {
  start: (args) => ipcRenderer.invoke('nodeDebug:start', args),
  read: (worktreeId) => ipcRenderer.invoke('nodeDebug:read', worktreeId),
  command: (worktreeId, command) => ipcRenderer.invoke('nodeDebug:command', worktreeId, command)
}
