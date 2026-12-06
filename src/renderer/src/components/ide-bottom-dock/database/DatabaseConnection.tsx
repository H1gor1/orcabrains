import { useId, useMemo, useRef, useState } from 'react'
import { Eye, EyeOff, ListTree, Play, Plug } from 'lucide-react'
import { assignUniqueListKeys } from '@/components/pull-request-page/checks/details-list-keys'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorMessage } from '@/runtime/errors/ipc-error'
import type {
  DatabaseApi,
  DatabaseDriver,
  DatabaseDriverId,
  DatabaseQueryResult
} from '../../../../../shared/database/database-contract'
import { DatabasePendingStatus } from './DatabasePendingStatus'

const DEFAULT_URLS: Record<DatabaseDriverId, string> = {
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
const DEFAULT_QUERIES: Record<DatabaseDriver['queryLanguage'], string> = {
  sql: 'SELECT 1;',
  mongodb: '{ "ping": 1 }',
  redis: 'PING'
}

type Operation = 'test' | 'inspect' | 'query'

export function DatabaseConnection({
  api,
  driver
}: {
  api: DatabaseApi
  driver: DatabaseDriver
}): React.JSX.Element {
  const t = useTranslate()
  const queryId = useId()
  const urlHintId = useId()
  const [url, setUrl] = useState(driver.id === 'snowflake' ? '' : DEFAULT_URLS[driver.id])
  const [showUrl, setShowUrl] = useState(false)
  const [query, setQuery] = useState(
    driver.id === 'oracle' ? 'SELECT 1 FROM dual' : DEFAULT_QUERIES[driver.queryLanguage]
  )
  const [result, setResult] = useState<DatabaseQueryResult | null>(null)
  const [version, setVersion] = useState<string | null>(null)
  const [busy, setBusy] = useState<Operation | null>(null)
  const [error, setError] = useState<{ operation: Operation; detail: string | undefined } | null>(
    null
  )
  const requestId = useRef(0)

  const run = async (operation: Operation): Promise<void> => {
    const connection = { driver: driver.id, url: url.trim() }
    if (busy || !connection.url || (operation === 'query' && !query.trim())) {
      return
    }

    const currentRequest = ++requestId.current
    setBusy(operation)
    setError(null)
    if (operation === 'test') {
      setVersion(null)
    } else {
      setResult(null)
    }
    try {
      const response =
        operation === 'test'
          ? await api.testConnection(connection)
          : operation === 'inspect'
            ? await api.inspectSchema(connection)
            : await api.executeQuery({ ...connection, query, maxRows: 500 })
      if (currentRequest === requestId.current) {
        if ('version' in response) {
          setVersion(response.version)
        } else {
          setResult(response)
        }
      }
    } catch (failure) {
      if (currentRequest === requestId.current) {
        setError({ operation, detail: readIpcErrorMessage(failure) })
      }
    }
    if (currentRequest === requestId.current) {
      setBusy(null)
    }
  }

  const changeUrl = (nextUrl: string): void => {
    requestId.current += 1
    setUrl(nextUrl)
    setBusy(null)
    setError(null)
    setResult(null)
    setVersion(null)
  }

  const pendingLabels = {
    test: t('ide.database.testingConnection', 'Testing connection…'),
    inspect: t('ide.database.inspecting', 'Inspecting database…'),
    query: t('ide.database.running', 'Running…')
  }
  const errors = {
    test: t('ide.database.testFailed', 'Could not connect to the database.'),
    inspect: t('ide.database.inspectFailed', 'Could not inspect the database.'),
    query: t('ide.database.queryFailed', 'Could not run the query or command.')
  }
  const queryLabels = {
    sql: t('ide.database.query', 'SQL query'),
    mongodb: t('ide.database.mongodbCommand', 'MongoDB command (Extended JSON)'),
    redis: t('ide.database.redisCommand', 'Redis command')
  }
  const canConnect = Boolean(url.trim()) && !busy
  const urlVisibilityLabel = showUrl
    ? t('ide.database.hideUrl', 'Hide connection URL')
    : t('ide.database.showUrl', 'Show connection URL')
  return (
    <>
      <div className="shrink-0 border-b border-border px-2 py-1.5">
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void run('test')
          }}
        >
          <div className="relative min-w-40 flex-1">
            <Input
              aria-label={t('ide.database.connectionUrl', 'Connection URL')}
              aria-describedby={driver.id === 'snowflake' ? urlHintId : undefined}
              density="compact"
              adornment="trailing"
              value={url}
              onChange={(event) => changeUrl(event.target.value)}
              placeholder={DEFAULT_URLS[driver.id]}
              type={showUrl ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
            />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-xs"
                  className="absolute inset-y-0 right-0.5 my-auto"
                  aria-label={urlVisibilityLabel}
                  onClick={() => setShowUrl((visible) => !visible)}
                >
                  {showUrl ? <EyeOff /> : <Eye />}
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" sideOffset={4}>
                {urlVisibilityLabel}
              </TooltipContent>
            </Tooltip>
          </div>
          <Button type="submit" size="toolbar" variant="outline" disabled={!canConnect}>
            <Plug />
            {t('ide.database.testConnection', 'Test connection')}
          </Button>
          <Button
            type="button"
            size="toolbar"
            variant="outline"
            disabled={!canConnect}
            onClick={() => void run('inspect')}
          >
            <ListTree />
            {t('ide.database.inspect', 'Inspect')}
          </Button>
        </form>
        {driver.id === 'snowflake' && (
          <p id={urlHintId} className="mt-1 text-xs text-muted-foreground">
            {t(
              'ide.database.snowflakeTokenHint',
              'Use a Snowflake bearer token as the URL password or in the token parameter.'
            )}
          </p>
        )}
        {version !== null && (
          <p role="status" className="mt-1 wrap-anywhere text-xs text-muted-foreground">
            {version
              ? t('ide.database.connectedVersion', 'Connected · {{version}}', { version })
              : t('ide.database.connected', 'Connection successful.')}
          </p>
        )}
      </div>
      <div className="shrink-0 border-b border-border px-2 py-1.5">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <Label htmlFor={queryId} variant="settings">
            {queryLabels[driver.queryLanguage]}
          </Label>
          {result && (
            <span role="status" className="ml-auto text-xs text-muted-foreground">
              {t('ide.database.resultCount', '{{count}} rows', { count: result.rows.length })}
              {result.truncated ? ` (${t('ide.database.limited', 'limited')})` : ''}
            </span>
          )}
          <Button
            size="toolbar"
            disabled={!canConnect || !query.trim()}
            onClick={() => void run('query')}
          >
            <Play />
            {driver.queryLanguage === 'sql'
              ? t('ide.database.run', 'Run query')
              : t('ide.database.runCommand', 'Run command')}
          </Button>
        </div>
        <Textarea
          id={queryId}
          variant="code"
          className="min-h-12 resize-y"
          rows={2}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          spellCheck={false}
        />
      </div>
      {busy && (
        <div className="px-2 py-1">
          <DatabasePendingStatus>{pendingLabels[busy]}</DatabasePendingStatus>
        </div>
      )}
      {error && (
        <p role="alert" className="wrap-anywhere px-2 py-1 text-xs text-destructive">
          {error.detail ?? errors[error.operation]}
        </p>
      )}
      {result && <DatabaseResults result={result} />}
    </>
  )
}

function DatabaseResults({ result }: { result: DatabaseQueryResult }): React.JSX.Element {
  const t = useTranslate()
  const { columns, rows } = useMemo(
    () => ({
      columns: assignUniqueListKeys(result.columns, (column) => column),
      rows: assignUniqueListKeys(result.rows, JSON.stringify).map(({ key, item }) => ({
        key,
        cells: assignUniqueListKeys(item, JSON.stringify)
      }))
    }),
    [result]
  )
  return (
    <div className="scrollbar-sleek min-h-16 flex-1 overflow-auto">
      <table className="w-full border-collapse text-left text-xs">
        <thead className="sticky top-0 bg-muted">
          <tr>
            {columns.map(({ key, item }) => (
              <th key={key} scope="col" className="border-b border-border px-3 py-2 font-medium">
                {item}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="hover:bg-muted/50">
              {row.cells.map(({ key, item }) => (
                <td
                  key={key}
                  className="max-w-64 truncate border-b border-border/60 px-3 py-1.5 font-mono"
                >
                  {item ?? t('ide.database.null', 'NULL')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
