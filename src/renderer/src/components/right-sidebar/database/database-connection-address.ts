import type { DatabaseDriverId } from '../../../../../shared/database/database-contract'

export const DEFAULT_URLS: Record<DatabaseDriverId, string> = {
  postgres: 'postgres://localhost/postgres',
  mysql: 'mysql://localhost/mysql',
  sqlite: 'sqlite::memory:',
  sqlserver: 'sqlserver://localhost:1433/master',
  oracle: 'oracle://localhost:1521/XEPDB1',
  clickhouse: 'clickhouse://localhost:8123/default',
  snowflake: 'snowflake://account.snowflakecomputing.com?database=DB&schema=PUBLIC&warehouse=WH',
  mongodb: 'mongodb://localhost:27017/test',
  redis: 'redis://localhost:6379'
}

export type DatabaseAddress = {
  host: string
  port: string
  database: string
  user: string
  password: string
  options: string
  protocol: string
}

export function readDatabaseAddress(url: string): DatabaseAddress {
  const parsed = new URL(url)
  return {
    host: parsed.hostname,
    port: parsed.port,
    database: decodeURIComponent(parsed.pathname.slice(1)),
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    options: parsed.search.slice(1),
    protocol: parsed.protocol.slice(0, -1)
  }
}

export function databaseAddressUrl(address: DatabaseAddress): string {
  const { host, port, database, user, password, options, protocol } = address
  const hostname = host.trim()
  const unbracketed = hostname.replace(/^\[|\]$/g, '')
  if (!unbracketed || /[\s/?@#\\[\]]/.test(unbracketed) || (port && !/^[0-9]{1,5}$/.test(port))) {
    return ''
  }
  const authority = unbracketed.includes(':') ? `[${unbracketed}]` : unbracketed
  const credentials =
    user || password
      ? `${encodeURIComponent(user)}${password ? `:${encodeURIComponent(password)}` : ''}@`
      : ''
  try {
    const url = new URL(`${protocol}://${credentials}${authority}${port ? `:${port}` : ''}`)
    if (port && (Number(port) < 1 || Number(port) > 65535)) {
      return ''
    }
    url.pathname = database ? `/${encodeURIComponent(database)}` : ''
    url.search = options.trim()
    return url.toString()
  } catch {
    return ''
  }
}
