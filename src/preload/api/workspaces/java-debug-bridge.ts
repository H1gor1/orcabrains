import { ipcRenderer } from 'electron'
import type { JavaDebugApi } from '../../../shared/ide-debug/java-debug-contract'

export const javaDebugApi: JavaDebugApi = {
  resolveJavaHome: (args) => ipcRenderer.invoke('javaDebug:resolveJavaHome', args),
  start: (args) => ipcRenderer.invoke('javaDebug:start', args),
  setBreakpoints: (worktreeId, breakpoints) =>
    ipcRenderer.invoke('javaDebug:setBreakpoints', worktreeId, breakpoints),
  read: (worktreeId) => ipcRenderer.invoke('javaDebug:read', worktreeId),
  command: (worktreeId, command) => ipcRenderer.invoke('javaDebug:command', worktreeId, command)
}
