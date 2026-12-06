import { useId, useMemo, useState } from 'react'
import { Play } from 'lucide-react'
import { assignUniqueListKeys } from '@/components/pull-request-page/checks/details-list-keys'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorMessage } from '@/runtime/errors/ipc-error'
import type {
  DatabaseApi,
  DatabaseDriver,
  DatabaseQueryResult
} from '../../../../../shared/database/database-contract'
import { DatabasePendingStatus } from './DatabasePendingStatus'

const DEFAULT_QUERIES: Record<DatabaseDriver['queryLanguage'], string> = {
  sql: 'SELECT 1;',
  mongodb: '{ "ping": 1 }',
  redis: 'PING'
}

export function DatabaseConsole({
  api,
  driver,
  url
}: {
  api: DatabaseApi
  driver: DatabaseDriver
  url: string
}): React.JSX.Element {
  const t = useTranslate()
  const queryId = useId()
  const [query, setQuery] = useState(
    driver.id === 'oracle' ? 'SELECT 1 FROM dual' : DEFAULT_QUERIES[driver.queryLanguage]
  )
  const [result, setResult] = useState<DatabaseQueryResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const queryLabels = {
    sql: t('ide.database.query', 'SQL query'),
    mongodb: t('ide.database.mongodbCommand', 'MongoDB command (Extended JSON)'),
    redis: t('ide.database.redisCommand', 'Redis command')
  }
  async function run(): Promise<void> {
    setBusy(true)
    setError(undefined)
    setResult(null)
    await api
      .executeQuery({ driver: driver.id, url, query, maxRows: 500 })
      .then(setResult, (failure: unknown) =>
        setError(
          readIpcErrorMessage(failure) ??
            t('ide.database.queryFailed', 'Could not run the query or command.')
        )
      )
    setBusy(false)
  }
  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Label htmlFor={queryId} variant="settings">
          {queryLabels[driver.queryLanguage]}
        </Label>
        <Button size="toolbar" disabled={busy || !query.trim()} onClick={() => void run()}>
          <Play />
          {driver.queryLanguage === 'sql'
            ? t('ide.database.run', 'Run query')
            : t('ide.database.runCommand', 'Run command')}
        </Button>
      </div>
      <Textarea
        id={queryId}
        variant="code"
        rows={4}
        spellCheck={false}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {busy && (
        <DatabasePendingStatus>{t('ide.database.running', 'Running…')}</DatabasePendingStatus>
      )}
      {error && (
        <p role="alert" className="wrap-anywhere text-xs text-destructive">
          {error}
        </p>
      )}
      {result && (
        <>
          <p role="status" className="text-xs text-muted-foreground">
            {t('ide.database.resultCount', '{{count}} rows', { count: result.rows.length })}
            {result.truncated ? ` (${t('ide.database.limited', 'limited')})` : ''}
          </p>
          <DatabaseResults result={result} />
        </>
      )}
    </div>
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
