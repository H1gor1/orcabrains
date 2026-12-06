import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import { readIpcErrorMessage } from '@/runtime/errors/ipc-error'
import type {
  DatabaseApi,
  DatabaseDriver,
  DatabaseDriverId
} from '../../../../../shared/database/database-contract'
import { DatabaseConnection } from './DatabaseConnection'
import { DatabasePendingStatus } from './DatabasePendingStatus'

type DriverCatalog = { drivers: DatabaseDriver[] } | { error: string | undefined } | null
type Downloads = Partial<Record<DatabaseDriverId, 'pending' | { error: string | undefined }>>

function DatabaseDrivers({ api }: { api: DatabaseApi }): React.JSX.Element {
  const t = useTranslate()
  const [catalog, setCatalog] = useState<DriverCatalog>(null)
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [selectedId, setSelectedId] = useState<DatabaseDriverId>('postgres')
  const [downloads, setDownloads] = useState<Downloads>({})

  useEffect(() => {
    let current = true
    void api.listDrivers().then(
      (drivers) => {
        if (current) {
          setCatalog({ drivers })
        }
      },
      (error: unknown) => {
        if (current) {
          setCatalog({ error: readIpcErrorMessage(error) })
        }
      }
    )
    return () => {
      current = false
    }
  }, [api, loadAttempt])

  const download = async (id: DatabaseDriverId): Promise<void> => {
    setDownloads((previous) => ({ ...previous, [id]: 'pending' }))
    try {
      await api.installDriver(id)
      setCatalog((previous) => {
        if (!previous || 'error' in previous) {
          return previous
        }
        return {
          drivers: previous.drivers.map((item) =>
            item.id === id ? { ...item, status: 'installed' } : item
          )
        }
      })
      setDownloads((previous) => ({ ...previous, [id]: undefined }))
    } catch (error) {
      setDownloads((previous) => ({ ...previous, [id]: { error: readIpcErrorMessage(error) } }))
    }
  }

  if (!catalog) {
    return (
      <div className="p-2">
        <DatabasePendingStatus>
          {t('ide.database.loadingDrivers', 'Loading drivers…')}
        </DatabasePendingStatus>
      </div>
    )
  }

  if ('error' in catalog) {
    return (
      <div className="flex flex-wrap items-center gap-2 p-2 text-xs">
        <p role="alert" className="wrap-anywhere text-destructive">
          {catalog.error ?? t('ide.database.loadFailed', 'Could not load database drivers.')}
        </p>
        <Button
          size="toolbar"
          variant="outline"
          onClick={() => {
            setCatalog(null)
            setLoadAttempt((attempt) => attempt + 1)
          }}
        >
          {t('ide.database.retry', 'Retry')}
        </Button>
      </div>
    )
  }

  const { drivers } = catalog
  const driver =
    drivers.find((item) => item.id === selectedId) ??
    drivers.find((item) => item.status === 'installed') ??
    drivers[0]
  if (!driver) {
    return (
      <p className="p-2 text-xs text-muted-foreground">
        {t('ide.database.noDrivers', 'No database drivers are available.')}
      </p>
    )
  }

  const statusDescriptions = {
    installed: t('ide.database.installed', 'Installed'),
    downloadable: t('ide.database.downloadable', 'Download required'),
    unavailable: t('ide.database.unavailable', 'Unavailable on this platform')
  }
  const downloadState = downloads[driver.id]
  const downloadFailure = downloadState !== 'pending' ? downloadState : undefined
  return (
    <div className="scrollbar-sleek flex h-full min-h-0 flex-col overflow-auto">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-2 py-1.5">
        <Select
          value={driver.id}
          onValueChange={(value) => {
            const selected = drivers.find((item) => item.id === value)
            if (selected) {
              setSelectedId(selected.id)
            }
          }}
        >
          <SelectTrigger size="xs" aria-label={t('ide.database.driver', 'Database driver')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            {drivers.map((item) => (
              <SelectItem
                key={item.id}
                value={item.id}
                description={statusDescriptions[item.status]}
              >
                {item.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {driver.status === 'downloadable' && (
          <>
            <Button
              size="toolbar"
              disabled={downloadState === 'pending'}
              onClick={() => void download(driver.id)}
            >
              <Download />
              {downloadFailure
                ? t('ide.database.retryDownload', 'Retry download')
                : t('ide.database.downloadDriver', 'Download driver')}
            </Button>
            {downloadState === 'pending' && (
              <DatabasePendingStatus>
                {t('ide.database.downloadingDriver', 'Downloading driver…')}
              </DatabasePendingStatus>
            )}
            {downloadFailure && (
              <p role="alert" className="wrap-anywhere text-xs text-destructive">
                {downloadFailure.error ??
                  t('ide.database.downloadFailed', 'Could not download the driver.')}
              </p>
            )}
          </>
        )}
        {driver.status === 'unavailable' && (
          <p className="text-xs text-muted-foreground">{statusDescriptions.unavailable}</p>
        )}
        {driver.id === 'oracle' && driver.status !== 'unavailable' && (
          <p className="text-xs text-muted-foreground">
            {t(
              'ide.database.oracleClientRequired',
              'Oracle connections require Oracle Client libraries on this machine.'
            )}
          </p>
        )}
      </div>
      {driver.status === 'installed' && (
        <DatabaseConnection key={driver.id} api={api} driver={driver} />
      )}
    </div>
  )
}

export default function IdeDatabaseToolWindow(): React.JSX.Element {
  const t = useTranslate()
  const api = window.api?.database
  return api ? (
    <DatabaseDrivers api={api} />
  ) : (
    <p className="p-2 text-xs text-muted-foreground">
      {t('ide.database.platformUnavailable', 'Database tools are unavailable in this window.')}
    </p>
  )
}
