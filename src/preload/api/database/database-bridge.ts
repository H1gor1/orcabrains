import { ipcRenderer } from 'electron'
import type { DatabaseApi } from '../../../shared/database/database-contract'

export const databaseApi: DatabaseApi = {
  listDrivers: () => ipcRenderer.invoke('database:listDrivers'),
  installDriver: (driver) => ipcRenderer.invoke('database:installDriver', driver),
  testConnection: (request) => ipcRenderer.invoke('database:testConnection', request),
  inspectSchema: (request) => ipcRenderer.invoke('database:inspectSchema', request),
  executeQuery: (request) => ipcRenderer.invoke('database:executeQuery', request)
}
