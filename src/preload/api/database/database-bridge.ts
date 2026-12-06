import { ipcRenderer } from 'electron'
import type { DatabaseApi } from '../../../shared/database/database-contract'

export const databaseApi: DatabaseApi = {
  listDrivers: () => ipcRenderer.invoke('database:listDrivers'),
  listConnections: () => ipcRenderer.invoke('database:listConnections'),
  readConnection: (id) => ipcRenderer.invoke('database:readConnection', id),
  saveConnection: (draft) => ipcRenderer.invoke('database:saveConnection', draft),
  removeConnection: (id) => ipcRenderer.invoke('database:removeConnection', id),
  installDriver: (driver) => ipcRenderer.invoke('database:installDriver', driver),
  installGridDriver: (driver) => ipcRenderer.invoke('database:installGridDriver', driver),
  readTableGrid: (request) => ipcRenderer.invoke('database:readTableGrid', request),
  applyTableGrid: (request) => ipcRenderer.invoke('database:applyTableGrid', request),
  testConnection: (request) => ipcRenderer.invoke('database:testConnection', request),
  inspectSchema: (request) => ipcRenderer.invoke('database:inspectSchema', request),
  executeQuery: (request) => ipcRenderer.invoke('database:executeQuery', request)
}
