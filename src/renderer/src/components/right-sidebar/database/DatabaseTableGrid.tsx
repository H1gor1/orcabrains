import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorMessage } from '@/runtime/errors/ipc-error'
import type {
  DatabaseApi,
  DatabaseDriver,
  DatabaseGridChange,
  DatabaseGridPage,
  DatabaseGridTarget
} from '../../../../../shared/database/database-contract'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { DatabaseGridCells, type GridDraft, type GridRow } from './DatabaseGridCells'
import { DatabaseGridPagination, DatabaseGridToolbar } from './DatabaseGridControls'
import { DatabasePendingStatus } from './DatabasePendingStatus'

const PAGE_SIZE = 50

export function DatabaseTableGrid({
  api,
  driver,
  target,
  profileName,
  onClose,
  onInstalled
}: {
  api: DatabaseApi
  driver: DatabaseDriver
  target: DatabaseGridTarget
  profileName: string
  onClose: () => void
  onInstalled: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [offset, setOffset] = useState(0)
  const [reload, setReload] = useState(0)
  const [loaded, setLoaded] = useState<{
    offset: number
    reload: number
    page?: DatabaseGridPage
    error?: string
  }>()
  const [drafts, setDrafts] = useState<ReadonlyMap<string, GridDraft>>(new Map())
  const [newRows, setNewRows] = useState<GridRow[]>([])
  const [editing, setEditing] = useState<{ row: string; column: string }>()
  const [closeRequested, setCloseRequested] = useState(false)
  const [working, setWorking] = useState(false)
  const [operationError, setOperationError] = useState<string>()
  const [changed, setChanged] = useState<number>()
  const current = loaded?.offset === offset && loaded.reload === reload ? loaded : undefined
  const page = current?.page
  const dirty = drafts.size > 0
  const rows = [
    ...(page?.result.rows.map((original, index) => ({ id: String(index), original })) ?? []),
    ...newRows
  ]

  useEffect(() => {
    if (!driver.gridInstalled) {
      return
    }
    const controller = new AbortController()
    void api.readTableGrid({ ...target, offset, limit: PAGE_SIZE }).then(
      (page) => {
        if (!controller.signal.aborted) {
          setLoaded({ offset, reload, page })
        }
      },
      (failure: unknown) => {
        if (!controller.signal.aborted) {
          setLoaded({
            offset,
            reload,
            error:
              readIpcErrorMessage(failure) ??
              t('ide.database.grid.loadFailed', 'Could not load the data grid.')
          })
        }
      }
    )
    return () => controller.abort()
  }, [api, driver.gridInstalled, offset, reload, target, t])

  function discard(): void {
    setEditing(undefined)
    setCloseRequested(false)
    setDrafts(new Map())
    setNewRows([])
    setOperationError(undefined)
  }

  async function download(): Promise<void> {
    setWorking(true)
    setOperationError(undefined)
    try {
      await api.installGridDriver(driver.id)
      onInstalled()
    } catch (failure) {
      setOperationError(
        readIpcErrorMessage(failure) ??
          t('ide.database.grid.installFailed', 'Could not install the grid driver.')
      )
    } finally {
      setWorking(false)
    }
  }

  async function submit(): Promise<void> {
    if (!page) {
      return
    }
    setWorking(true)
    setChanged(undefined)
    setOperationError(undefined)
    try {
      const changes = gridChanges(rows, drafts, page)
      const result = await api.applyTableGrid({ ...target, changes, revision: page.revision })
      discard()
      setChanged(result.changed)
      setReload((value) => value + 1)
    } catch (failure) {
      setOperationError(
        readIpcErrorMessage(failure) ??
          t('ide.database.grid.submitFailed', 'Could not apply the grid changes.')
      )
    } finally {
      setWorking(false)
    }
  }

  function requestClose(): void {
    if (!working && !dirty && !editing) {
      onClose()
    } else if (!working) {
      setCloseRequested(true)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          requestClose()
        }
      }}
    >
      <DialogContent
        size="review"
        showCloseButton
        className="h-[min(42rem,calc(100dvh-3rem))] sm:max-w-5xl"
      >
        <DialogHeader>
          <DialogTitle>
            <span className="block truncate">{target.relation.name}</span>
          </DialogTitle>
          <DialogDescription>
            <span className="block truncate">
              {profileName} · {target.relation.schema}
            </span>
          </DialogDescription>
        </DialogHeader>
        {!driver.gridInstalled && (
          <div className="flex items-start">
            <Button size="toolbar" disabled={working} onClick={() => void download()}>
              <Download />
              {working
                ? t('ide.database.downloadingDriver', 'Downloading driver…')
                : t('ide.database.grid.download', 'Download grid driver')}
            </Button>
          </div>
        )}
        {driver.gridInstalled && !current && (
          <DatabasePendingStatus>
            {t('ide.database.grid.loading', 'Loading rows…')}
          </DatabasePendingStatus>
        )}
        {closeRequested && (dirty || editing) && (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2 text-xs">
            <p>
              {t(
                'ide.database.grid.confirmDiscard',
                'Discard the staged changes and close the grid?'
              )}
            </p>
            <Button size="xs" variant="ghost" onClick={() => setCloseRequested(false)}>
              {t('common.cancel', 'Cancel')}
            </Button>
            <Button size="xs" variant="secondary" onClick={onClose}>
              {t('ide.database.grid.discardClose', 'Discard and close')}
            </Button>
          </div>
        )}
        {(operationError || current?.error) && (
          <p role="alert" className="wrap-anywhere text-xs text-destructive">
            {operationError ?? current?.error}
          </p>
        )}
        {current?.error && (
          <Button
            className="self-start"
            variant="outline"
            size="xs"
            onClick={() => setReload((value) => value + 1)}
          >
            {t('ide.database.retry', 'Retry')}
          </Button>
        )}
        {page && (
          <>
            <DatabaseGridToolbar
              page={page}
              pending={drafts.size}
              working={working}
              editing={Boolean(editing)}
              closeRequested={closeRequested}
              changed={changed}
              onAdd={() => {
                const id = createNonSecureContextUuid()
                setNewRows((current) => [...current, { id, original: null }])
                setDrafts((current) => new Map(current).set(id, { values: new Map() }))
              }}
              onApply={() => void submit()}
              onDiscard={discard}
              onReload={() => {
                setChanged(undefined)
                setReload((value) => value + 1)
              }}
            />
            <DatabaseGridCells
              key={JSON.stringify([offset, reload])}
              rows={rows}
              columns={page.result.columns}
              keys={page.keyColumns}
              sqlite={driver.id === 'sqlite'}
              drafts={drafts}
              busy={working || closeRequested}
              writable={page.writable}
              maxChanges={page.maxChanges}
              editing={editing}
              onEdit={setEditing}
              onUpdate={(id, draft) => {
                setDrafts((current) => {
                  const next = new Map(current)
                  if (
                    draft?.deleted ||
                    draft?.values.size ||
                    (draft && newRows.some((row) => row.id === id))
                  ) {
                    next.set(id, draft)
                  } else {
                    next.delete(id)
                  }
                  return next
                })
                if (!draft) {
                  setNewRows((current) => current.filter((row) => row.id !== id))
                }
              }}
            />
            <DatabaseGridPagination
              offset={offset}
              count={page.result.rows.length}
              hasMore={page.result.truncated}
              blocked={dirty || working || Boolean(editing)}
              onPage={(direction) => setOffset((value) => value + direction * PAGE_SIZE)}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function gridChanges(
  rows: GridRow[],
  drafts: ReadonlyMap<string, GridDraft>,
  page: DatabaseGridPage
): DatabaseGridChange[] {
  return rows.flatMap(({ id, original }): DatabaseGridChange[] => {
    const draft = drafts.get(id)
    if (!draft) {
      return []
    }
    const values = Array.from(draft.values, ([column, value]) => ({ column, value }))
    if (!original) {
      return [{ kind: 'insert', values }]
    }
    const key = page.keyColumns.map((column) => ({
      column,
      value: original[page.result.columns.indexOf(column)] ?? null
    }))
    return draft.deleted ? [{ kind: 'delete', key }] : [{ kind: 'update', key, values }]
  })
}
