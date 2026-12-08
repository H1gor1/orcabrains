import { useState } from 'react'
import { ChevronDown, Database, Ellipsis, RefreshCw, Table2, Terminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorMessage } from '@/runtime/errors/ipc-error'
import type {
  DatabaseApi,
  DatabaseConnectionProfile,
  DatabaseDriver,
  DatabaseGridRelation,
  DatabaseSchemaResult
} from '../../../../../shared/database/database-contract'
import { DatabasePendingStatus } from './DatabasePendingStatus'

export function DatabaseProfileRow({
  api,
  profile,
  driver,
  onOpen,
  onBrowse,
  onRemove
}: {
  api: DatabaseApi
  profile: DatabaseConnectionProfile
  driver?: DatabaseDriver
  onOpen: (profile: DatabaseConnectionProfile, kind: 'edit' | 'console') => Promise<void>
  onBrowse: (relation: DatabaseGridRelation) => void
  onRemove: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<DatabaseSchemaResult>()
  const [error, setError] = useState<string>()
  const installed = driver?.status === 'installed'
  async function refresh(): Promise<void> {
    setLoading(true)
    setError(undefined)
    await api
      .readConnection(profile.id)
      .then((url) => api.inspectSchema({ driver: profile.driver, url }))
      .then(setResult, (failure: unknown) =>
        setError(
          readIpcErrorMessage(failure) ??
            t('ide.database.inspectFailed', 'Could not inspect the database.')
        )
      )
    setLoading(false)
  }
  return (
    <Collapsible
      open={open}
      onOpenChange={(expanded) => {
        setOpen(expanded)
        if (expanded && installed && !loading && !result) {
          void refresh()
        }
      }}
    >
      <div className="flex min-w-0 items-center gap-1">
        <CollapsibleTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="min-w-0 flex-1 justify-start"
            title={profile.name}
          >
            <ChevronDown className={open ? 'shrink-0' : '-rotate-90 shrink-0'} />
            <Database className="shrink-0" />
            <span className="min-w-0 truncate">{profile.name}</span>
          </Button>
        </CollapsibleTrigger>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t('ide.database.connectionActions', 'Connection actions')}
            >
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              disabled={!installed}
              onSelect={() => void onOpen(profile, 'console')}
            >
              <Terminal />
              {t('ide.database.console', 'Query console')}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={!installed || loading}
              onSelect={() => {
                setOpen(true)
                void refresh()
              }}
            >
              <RefreshCw />
              {t('ide.database.refreshObjects', 'Refresh objects')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void onOpen(profile, 'edit')}>
              {t('ide.database.editConnection', 'Edit connection')}
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={onRemove}>
              {t('ide.database.removeConnection', 'Remove connection')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <CollapsibleContent className="ml-6 min-w-0">
        {!installed && (
          <Button variant="ghost" size="xs" onClick={() => void onOpen(profile, 'edit')}>
            {t('ide.database.configureDriver', 'Configure driver')}
          </Button>
        )}
        {loading && (
          <DatabasePendingStatus>
            {t('ide.database.inspecting', 'Inspecting database…')}
          </DatabasePendingStatus>
        )}
        {error && (
          <p role="alert" className="wrap-anywhere text-xs text-destructive">
            {error}
          </p>
        )}
        {result && (
          <DatabaseObjects
            result={result}
            onBrowse={onBrowse}
            onEdit={() => void onOpen(profile, 'edit')}
          />
        )}
      </CollapsibleContent>
    </Collapsible>
  )
}

function DatabaseObjects({
  result,
  onBrowse,
  onEdit
}: {
  result: DatabaseSchemaResult
  onBrowse: (relation: DatabaseGridRelation) => void
  onEdit: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const schemas = new Map<string, Map<string, { name: string; type: string; identity?: string }>>()
  for (const [schema, name, type, identity] of result.rows) {
    if (schema === null) {
      continue
    }
    const objects = schemas.get(schema) ?? new Map()
    if (name !== null) {
      objects.set(JSON.stringify([name, type, identity]), {
        name,
        type: type ?? '',
        identity: identity ?? undefined
      })
    }
    schemas.set(schema, objects)
  }
  return (
    <>
      {result.database && (
        <p className="truncate px-1 py-1 text-xs text-muted-foreground" title={result.database}>
          {t('ide.database.connectedDatabase', 'Connected database: {{database}}', {
            database: result.database
          })}
        </p>
      )}
      {Array.from(schemas, ([schema, objects]) => (
        <details key={schema} className="min-w-0">
          <summary className="cursor-pointer truncate px-1 py-1 text-xs font-medium" title={schema}>
            {schema}
          </summary>
          {!objects.size && (
            <p className="px-1 py-1 pl-3 text-xs text-muted-foreground">
              {t('ide.database.emptySchema', 'No accessible objects in this schema.')}
            </p>
          )}
          <ul className="space-y-1 pl-3">
            {Array.from(objects, ([key, item]) => (
              <li key={key}>
                <Button
                  variant="ghost"
                  size="xs"
                  className="w-full min-w-0 justify-start"
                  title={item.type ? `${item.name} · ${item.type}` : item.name}
                  onClick={() => onBrowse({ schema, name: item.name, identity: item.identity })}
                >
                  <Table2 className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="truncate">{item.name}</span>
                </Button>
              </li>
            ))}
          </ul>
        </details>
      ))}
      {!schemas.size && (
        <p className="px-1 py-1 text-xs text-muted-foreground">
          {t('ide.database.emptyObjects', 'No database objects found.')}
        </p>
      )}
      {result.database && !result.rows.some(([, name]) => name !== null) && (
        <Button variant="ghost" size="xs" onClick={onEdit}>
          {t('ide.database.editConnection', 'Edit connection')}
        </Button>
      )}
      {result.truncated && (
        <p className="px-1 py-1 text-xs text-muted-foreground">
          {t('ide.database.limited', 'limited')}
        </p>
      )}
    </>
  )
}
