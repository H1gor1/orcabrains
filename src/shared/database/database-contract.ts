export const DATABASE_DRIVER_CATALOG = [
  { id: 'postgres', name: 'PostgreSQL', defaultPort: 5432, queryLanguage: 'sql' },
  { id: 'mysql', name: 'MySQL / MariaDB', defaultPort: 3306, queryLanguage: 'sql' },
  { id: 'sqlite', name: 'SQLite', defaultPort: null, queryLanguage: 'sql' },
  { id: 'sqlserver', name: 'Microsoft SQL Server', defaultPort: 1433, queryLanguage: 'sql' },
  { id: 'oracle', name: 'Oracle Database', defaultPort: 1521, queryLanguage: 'sql' },
  { id: 'clickhouse', name: 'ClickHouse', defaultPort: 8123, queryLanguage: 'sql' },
  { id: 'snowflake', name: 'Snowflake', defaultPort: 443, queryLanguage: 'sql' },
  { id: 'mongodb', name: 'MongoDB', defaultPort: 27017, queryLanguage: 'mongodb' },
  { id: 'redis', name: 'Redis', defaultPort: 6379, queryLanguage: 'redis' }
] as const

export type DatabaseDriverId = (typeof DATABASE_DRIVER_CATALOG)[number]['id']

export type DatabaseDriver = {
  id: DatabaseDriverId
  name: string
  defaultPort: number | null
  status: 'installed' | 'downloadable' | 'unavailable'
  gridInstalled: boolean
  queryLanguage: (typeof DATABASE_DRIVER_CATALOG)[number]['queryLanguage']
}

export type DatabaseQueryResult = {
  columns: string[]
  rows: (string | null)[][]
  truncated: boolean
}

export type DatabaseSchemaResult = DatabaseQueryResult & { database?: string }

export type DatabaseConnectionProfile = {
  id: string
  name: string
  driver: DatabaseDriverId
  remember: boolean
}

export type DatabaseConnectionDraft = Omit<DatabaseConnectionProfile, 'id'> & {
  id?: string
  url: string
}

export type DatabaseGridRelation = { schema: string; name: string; identity?: string }

export type DatabaseGridTarget = {
  connectionId: string
  relation: DatabaseGridRelation
}

export type DatabaseGridCell = { column: string; value: string | null }
export type DatabaseGridChange =
  | { kind: 'insert'; values: DatabaseGridCell[] }
  | { kind: 'update'; key: DatabaseGridCell[]; values: DatabaseGridCell[] }
  | { kind: 'delete'; key: DatabaseGridCell[] }

export type DatabaseGridPage = {
  result: DatabaseQueryResult
  keyColumns: string[]
  writable: boolean
  insertable: boolean
  maxChanges: number
  revision: string
}

export type DatabaseApi = {
  listDrivers(): Promise<DatabaseDriver[]>
  listConnections(): Promise<DatabaseConnectionProfile[]>
  readConnection(id: string): Promise<string>
  saveConnection(draft: DatabaseConnectionDraft): Promise<DatabaseConnectionProfile>
  removeConnection(id: string): Promise<void>
  installDriver(driver: DatabaseDriverId): Promise<void>
  installGridDriver(driver: DatabaseDriverId): Promise<void>
  readTableGrid(
    request: DatabaseGridTarget & { offset: number; limit: number }
  ): Promise<DatabaseGridPage>
  applyTableGrid(
    request: DatabaseGridTarget & { changes: DatabaseGridChange[]; revision: string }
  ): Promise<{ changed: number }>
  testConnection(request: { driver: DatabaseDriverId; url: string }): Promise<{ version: string }>
  inspectSchema(request: { driver: DatabaseDriverId; url: string }): Promise<DatabaseSchemaResult>
  executeQuery(request: {
    driver: DatabaseDriverId
    url: string
    query: string
    maxRows?: number
  }): Promise<DatabaseQueryResult>
}
