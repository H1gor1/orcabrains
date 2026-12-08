import { ipcRenderer } from 'electron'
import type { DockerIsolationApi } from '../../../shared/docker-isolation/docker-isolation-contract'

export const dockerIsolationApi: DockerIsolationApi = {
  get: (target) => ipcRenderer.invoke('dockerIsolation:get', target),
  setEnabled: (request) => ipcRenderer.invoke('dockerIsolation:setEnabled', request),
  profile: (request) => ipcRenderer.invoke('dockerIsolation:profile', request),
  action: (request) => ipcRenderer.invoke('dockerIsolation:action', request),
  databases: (request) => ipcRenderer.invoke('dockerIsolation:databases', request),
  run: (request) => ipcRenderer.invoke('dockerIsolation:run', request),
  listSeeds: (target) => ipcRenderer.invoke('dockerIsolation:listSeeds', target),
  generateSeed: (request) => ipcRenderer.invoke('dockerIsolation:generateSeed', request),
  cleanup: (target) => ipcRenderer.invoke('dockerIsolation:cleanup', target)
}
