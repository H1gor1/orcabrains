import { ipcRenderer } from 'electron'
import type { DockerServicesApi } from '../../../shared/docker-services/docker-services-contract'

export const dockerServicesApi: DockerServicesApi = {
  inspect: (request) => ipcRenderer.invoke('dockerServices:inspect', request),
  runAction: (request) => ipcRenderer.invoke('dockerServices:runAction', request),
  readLogs: (request) => ipcRenderer.invoke('dockerServices:readLogs', request)
}
