import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorMessage } from '@/runtime/errors/ipc-error'
import type {
  DatabaseApi,
  DatabaseConnectionProfile,
  DatabaseDriver,
  DatabaseDriverId,
  DatabaseGridTarget
} from '../../../../../shared/database/database-contract'
import { DatabaseConsole } from './DatabaseConsole'
import { DatabaseConnectionDialog } from './DatabaseConnectionDialog'
import { DatabaseProfileRow } from './DatabaseProfileRow'
import { DatabaseTableGrid } from './DatabaseTableGrid'
import { DatabasePendingStatus } from './DatabasePendingStatus'

type ConnectionEditor = { profile: DatabaseConnectionProfile; url: string }
type DialogRoute =
  | { kind: 'new' }
  | { kind: 'edit' | 'console'; connection: ConnectionEditor }
  | { kind: 'grid'; profile: DatabaseConnectionProfile; target: DatabaseGridTarget }
  | { kind: 'remove'; profile: DatabaseConnectionProfile }

export default function IdeDatabaseToolWindow(): React.JSX.Element | null {
  const api = window.api.database
  return api ? <DatabasePanel api={api} /> : null
}

function DatabasePanel({ api }: { api: DatabaseApi }): React.JSX.Element {
  const t = useTranslate()
  const [catalog, setCatalog] = useState<{
    drivers: DatabaseDriver[]
    profiles: DatabaseConnectionProfile[]
  }>()
  const [error, setError] = useState<string>()
  const [revision, setRevision] = useState(0)
  const [profileRevisions, setProfileRevisions] = useState<Record<string, number>>({})
  const [dialog, setDialog] = useState<DialogRoute | null>(null)
  const [removing, setRemoving] = useState(false)
  const [removeError, setRemoveError] = useState<string>()

  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([api.listDrivers(), api.listConnections()]).then(
      ([drivers, profiles]) => {
        if (!controller.signal.aborted) {
          setCatalog({ drivers, profiles })
        }
      },
      (failure: unknown) => {
        if (!controller.signal.aborted) {
          setError(
            readIpcErrorMessage(failure) ??
              t('ide.database.loadFailed', 'Could not load database drivers.')
          )
        }
      }
    )
    return () => controller.abort()
  }, [api, revision, t])

  function updateDriver(id: DatabaseDriverId, gridInstalled?: boolean): void {
    setCatalog(
      (current) =>
        current && {
          ...current,
          drivers: current.drivers.map((driver) =>
            driver.id === id
              ? {
                  ...driver,
                  status: 'installed',
                  gridInstalled: gridInstalled ?? driver.gridInstalled
                }
              : driver
          )
        }
    )
  }

  function saved(profile: DatabaseConnectionProfile): void {
    setProfileRevisions((current) => ({ ...current, [profile.id]: (current[profile.id] ?? 0) + 1 }))
    setCatalog(
      (current) =>
        current && {
          ...current,
          profiles: [...current.profiles.filter((item) => item.id !== profile.id), profile].sort(
            (a, b) => a.name.localeCompare(b.name)
          )
        }
    )
    setDialog(null)
  }

  async function openProfile(
    profile: DatabaseConnectionProfile,
    kind: 'edit' | 'console'
  ): Promise<void> {
    setError(undefined)
    await api.readConnection(profile.id).then(
      (url) => setDialog({ kind, connection: { profile, url } }),
      (failure: unknown) =>
        setError(
          readIpcErrorMessage(failure) ??
            t('ide.database.connectionActionFailed', 'Could not complete the connection action.')
        )
    )
  }

  async function remove(profile: DatabaseConnectionProfile): Promise<void> {
    setRemoving(true)
    await api.removeConnection(profile.id).then(
      () => {
        setCatalog(
          (current) =>
            current && {
              ...current,
              profiles: current.profiles.filter((item) => item.id !== profile.id)
            }
        )
        setDialog(null)
      },
      (failure: unknown) =>
        setRemoveError(
          readIpcErrorMessage(failure) ??
            t('ide.database.connectionActionFailed', 'Could not complete the connection action.')
        )
    )
    setRemoving(false)
  }

  const consoleDriver =
    dialog?.kind === 'console'
      ? catalog?.drivers.find((driver) => driver.id === dialog.connection.profile.driver)
      : undefined

  const gridDriver =
    dialog?.kind === 'grid'
      ? catalog?.drivers.find((driver) => driver.id === dialog.profile.driver)
      : undefined

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border px-3 py-1.5">
        <h2 className="min-w-0 truncate text-xs font-medium">
          {t('ide.database.title', 'Database')}
        </h2>
        <Button
          size="toolbar"
          variant="outline"
          disabled={!catalog}
          onClick={() => setDialog({ kind: 'new' })}
        >
          <Plus />
          {t('ide.database.newConnection', 'New connection')}
        </Button>
      </div>
      {error && (
        <div className="p-3">
          <p role="alert" className="wrap-anywhere text-xs text-destructive">
            {error}
          </p>
          {!catalog && (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                setError(undefined)
                setRevision((value) => value + 1)
              }}
            >
              {t('ide.database.retry', 'Retry')}
            </Button>
          )}
        </div>
      )}
      {!catalog && !error && (
        <div className="p-3">
          <DatabasePendingStatus>
            {t('ide.database.loadingDrivers', 'Loading drivers…')}
          </DatabasePendingStatus>
        </div>
      )}
      {catalog && !catalog.profiles.length && (
        <p className="p-3 text-xs text-muted-foreground">
          {t(
            'ide.database.emptyConnections',
            'Add a connection to browse schemas and run queries.'
          )}
        </p>
      )}
      <div className="scrollbar-sleek min-h-0 flex-1 overflow-auto p-1">
        {catalog?.profiles.map((profile) => (
          <DatabaseProfileRow
            key={`${profile.id}:${profileRevisions[profile.id] ?? 0}`}
            api={api}
            profile={profile}
            driver={catalog.drivers.find((item) => item.id === profile.driver)}
            onOpen={openProfile}
            onBrowse={(relation) =>
              setDialog({ kind: 'grid', profile, target: { connectionId: profile.id, relation } })
            }
            onRemove={() => {
              setRemoveError(undefined)
              setDialog({ kind: 'remove', profile })
            }}
          />
        ))}
      </div>
      {dialog?.kind === 'grid' && gridDriver && (
        <DatabaseTableGrid
          key={JSON.stringify(dialog.target)}
          api={api}
          driver={gridDriver}
          target={dialog.target}
          profileName={dialog.profile.name}
          onClose={() => setDialog(null)}
          onInstalled={() => updateDriver(gridDriver.id, true)}
        />
      )}
      <Dialog
        open={dialog !== null && dialog.kind !== 'grid'}
        onOpenChange={(open) => {
          if (!open && !removing) {
            setDialog(null)
          }
        }}
      >
        {catalog && (dialog?.kind === 'new' || dialog?.kind === 'edit') && (
          <DatabaseConnectionDialog
            api={api}
            drivers={catalog.drivers}
            existing={dialog.kind === 'edit' ? dialog.connection : undefined}
            onDriverInstalled={updateDriver}
            onSaved={saved}
            onClose={() => setDialog(null)}
          />
        )}
        {dialog?.kind === 'console' && consoleDriver && (
          <DialogContent size="review">
            <DialogHeader>
              <DialogTitle>{dialog.connection.profile.name}</DialogTitle>
              <DialogDescription>{t('ide.database.console', 'Query console')}</DialogDescription>
            </DialogHeader>
            <DatabaseConsole api={api} driver={consoleDriver} url={dialog.connection.url} />
          </DialogContent>
        )}
        {dialog?.kind === 'remove' && (
          <DialogContent size="confirm">
            <DialogHeader>
              <DialogTitle>{t('ide.database.removeConnection', 'Remove connection')}</DialogTitle>
              <DialogDescription>
                {t(
                  'ide.database.removeConnectionDescription',
                  'Remove {{name}} from your connections?',
                  { name: dialog.profile.name }
                )}
              </DialogDescription>
            </DialogHeader>
            {removeError && (
              <p role="alert" className="text-xs text-destructive">
                {removeError}
              </p>
            )}
            <DialogFooter>
              <Button variant="outline" disabled={removing} onClick={() => setDialog(null)}>
                {t('common.cancel', 'Cancel')}
              </Button>
              <Button
                variant="destructive"
                disabled={removing}
                onClick={() => void remove(dialog.profile)}
              >
                {t('ide.database.removeConnection', 'Remove connection')}
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  )
}
