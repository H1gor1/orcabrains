import { useId, useState } from 'react'
import { Download, Plug } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { DatabaseField } from './DatabaseField'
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
  DatabaseConnectionProfile,
  DatabaseDriver,
  DatabaseDriverId
} from '../../../../../shared/database/database-contract'
import {
  databaseAddressUrl,
  DEFAULT_URLS,
  readDatabaseAddress,
  type DatabaseAddress
} from './database-connection-address'

type ConnectionEditor = { profile: DatabaseConnectionProfile; url: string }

export function DatabaseConnectionDialog({
  api,
  drivers,
  existing,
  onDriverInstalled,
  onSaved,
  onClose
}: {
  api: DatabaseApi
  drivers: DatabaseDriver[]
  existing?: ConnectionEditor
  onDriverInstalled: (id: DatabaseDriverId, gridInstalled?: boolean) => void
  onSaved: (profile: DatabaseConnectionProfile) => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [driverId, setDriverId] = useState<DatabaseDriverId>(existing?.profile.driver ?? 'postgres')
  const [name, setName] = useState(existing?.profile.name ?? '')
  const [automaticName, setAutomaticName] = useState(!existing)
  const [useUrl, setUseUrl] = useState(Boolean(existing))
  const [rawUrl, setRawUrl] = useState(existing?.url ?? '')
  const [remember, setRemember] = useState(existing?.profile.remember ?? false)
  const [busy, setBusy] = useState<'install' | 'test' | 'save' | null>(null)
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>()
  const driver = drivers.find((item) => item.id === driverId)
  const urlOnly = driverId === 'sqlite' || driverId === 'snowflake'
  const urlMode = urlOnly || useUrl

  function defaultAddress(id: DatabaseDriverId): DatabaseAddress {
    return readDatabaseAddress(id === 'sqlite' ? DEFAULT_URLS.postgres : DEFAULT_URLS[id])
  }

  const [address, setAddress] = useState(() => {
    try {
      if (existing && existing.profile.driver !== 'sqlite') {
        return readDatabaseAddress(existing.url)
      }
    } catch {}
    return defaultAddress(existing?.profile.driver ?? 'postgres')
  })
  const url = urlMode
    ? (rawUrl || (driverId === 'sqlite' ? DEFAULT_URLS.sqlite : '')).trim()
    : databaseAddressUrl(address)
  const profileName = automaticName ? (driver?.name ?? '') : name.trim()
  const installed = driver?.status === 'installed'
  const formId = useId()

  function selectDriver(id: string): void {
    const next = drivers.find((item) => item.id === id)
    if (!next) {
      return
    }
    setDriverId(next.id)
    setAddress(defaultAddress(next.id))
    setRawUrl('')
    setUseUrl(false)
    setFeedback(undefined)
  }

  function update(field: keyof DatabaseAddress, value: string): void {
    setAddress((current) => ({ ...current, [field]: value }))
    setFeedback(undefined)
  }

  async function submit(action: 'install' | 'test' | 'save'): Promise<void> {
    if (busy || !driver) {
      return
    }
    setBusy(action)
    setFeedback(undefined)
    try {
      if (action === 'install') {
        await api.installDriver(driver.id)
        const installed = await api.listDrivers().catch(() => [])
        onDriverInstalled(driver.id, installed.find((item) => item.id === driver.id)?.gridInstalled)
      } else if (action === 'test') {
        const { version } = await api.testConnection({ driver: driver.id, url })
        setFeedback({
          error: false,
          text: version
            ? t('ide.database.connectedVersion', 'Connected · {{version}}', { version })
            : t('ide.database.connected', 'Connection successful.')
        })
      } else {
        const profile = await api.saveConnection({
          id: existing?.profile.id,
          driver: driver.id,
          name: profileName,
          url,
          remember
        })
        onSaved(profile)
      }
    } catch (failure) {
      setFeedback({
        error: true,
        text:
          readIpcErrorMessage(failure) ??
          t('ide.database.connectionActionFailed', 'Could not complete the connection action.')
      })
    }
    setBusy(null)
  }

  function changeAddressMode(): void {
    if (urlMode) {
      try {
        setAddress(readDatabaseAddress(rawUrl))
      } catch {}
    } else {
      setRawUrl(url)
    }
    setUseUrl(!urlMode)
    setFeedback(undefined)
  }

  const databaseLabel =
    driverId === 'oracle'
      ? t('ide.database.serviceName', 'Service name')
      : t('ide.database.databaseName', 'Database')

  return (
    <DialogContent
      size="form"
      onEscapeKeyDown={(event) => {
        if (busy) {
          event.preventDefault()
        }
      }}
      onPointerDownOutside={(event) => {
        if (busy) {
          event.preventDefault()
        }
      }}
    >
      <DialogHeader>
        <DialogTitle>
          {existing
            ? t('ide.database.editConnection', 'Edit connection')
            : t('ide.database.newConnection', 'New connection')}
        </DialogTitle>
        <DialogDescription>
          {t(
            'ide.database.connectionDescription',
            'Configure and test a connection before opening its database objects.'
          )}
        </DialogDescription>
      </DialogHeader>
      <form
        id={formId}
        className="grid min-w-0 gap-4"
        onSubmit={(event) => {
          event.preventDefault()
          if (url && profileName) {
            void submit('save')
          }
        }}
      >
        <fieldset className="grid min-w-0 gap-4" disabled={Boolean(busy)}>
          <div className="grid gap-3 sm:grid-cols-2">
            <DatabaseField
              label={t('ide.database.connectionName', 'Connection name')}
              value={automaticName ? (driver?.name ?? '') : name}
              maxLength={120}
              onChange={(value) => {
                setAutomaticName(false)
                setName(value)
              }}
            />
            <label className="grid min-w-0 gap-1.5">
              <span className="text-xs font-medium">
                {t('ide.database.driver', 'Database driver')}
              </span>
              <Select value={driverId} onValueChange={selectDriver} disabled={Boolean(busy)}>
                <SelectTrigger aria-label={t('ide.database.driver', 'Database driver')}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {drivers.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          </div>
          <div className="grid gap-3 border-t border-border pt-3">
            {!urlOnly && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium">
                  {t('ide.database.connectionDetails', 'Connection details')}
                </span>
                <Button type="button" variant="ghost" size="xs" onClick={changeAddressMode}>
                  {urlMode
                    ? t('ide.database.useFields', 'Use separate fields')
                    : t('ide.database.useUrl', 'Use connection URL')}
                </Button>
              </div>
            )}
            {urlMode ? (
              <DatabaseField
                label={t('ide.database.connectionUrl', 'Connection URL')}
                value={rawUrl}
                placeholder={DEFAULT_URLS[driverId]}
                type="password"
                onChange={(value) => {
                  setRawUrl(value)
                  setFeedback(undefined)
                }}
              />
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_6rem]">
                  <DatabaseField
                    label={t('ide.database.host', 'Host')}
                    value={address.host}
                    onChange={(value) => update('host', value)}
                  />
                  <DatabaseField
                    label={t('ide.database.port', 'Port')}
                    value={address.port}
                    placeholder={String(driver?.defaultPort ?? '')}
                    inputMode="numeric"
                    onChange={(value) => update('port', value)}
                  />
                </div>
                <DatabaseField
                  label={databaseLabel}
                  value={address.database}
                  onChange={(value) => update('database', value)}
                />
                <div className="grid gap-3 sm:grid-cols-2">
                  <DatabaseField
                    label={t('ide.database.user', 'User')}
                    value={address.user}
                    onChange={(value) => update('user', value)}
                  />
                  <DatabaseField
                    label={t('ide.database.password', 'Password')}
                    value={address.password}
                    type="password"
                    onChange={(value) => update('password', value)}
                  />
                </div>
                <details className="grid gap-2">
                  <summary className="cursor-pointer text-xs font-medium">
                    {t('ide.database.advancedOptions', 'Advanced options')}
                  </summary>
                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    <DatabaseField
                      label={t('ide.database.protocol', 'Protocol')}
                      value={address.protocol}
                      onChange={(value) => update('protocol', value)}
                    />
                    <DatabaseField
                      label={t('ide.database.urlParameters', 'URL parameters')}
                      value={address.options}
                      type="password"
                      onChange={(value) => update('options', value)}
                    />
                  </div>
                </details>
              </>
            )}
            {driverId === 'oracle' && (
              <p className="text-xs text-muted-foreground">
                {t(
                  'ide.database.oracleClientRequired',
                  'Oracle connections require Oracle Client libraries on this machine.'
                )}
              </p>
            )}
            {driverId === 'snowflake' && (
              <p className="text-xs text-muted-foreground">
                {t(
                  'ide.database.snowflakeTokenHint',
                  'Use a Snowflake bearer token as the URL password or in the token parameter.'
                )}
              </p>
            )}
          </div>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox
              checked={remember}
              onCheckedChange={(checked) => setRemember(checked === true)}
            />
            <span>{t('ide.database.rememberConnection', 'Remember on this device')}</span>
          </label>
        </fieldset>
        <div className="flex flex-wrap items-center gap-2" aria-live="polite">
          {driver?.status === 'downloadable' && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={Boolean(busy)}
              onClick={() => void submit('install')}
            >
              <Download />
              {busy === 'install'
                ? t('ide.database.downloadingDriver', 'Downloading driver…')
                : t('ide.database.downloadDriver', 'Download driver')}
            </Button>
          )}
          {driver?.status === 'unavailable' && (
            <p className="text-xs text-muted-foreground">
              {t('ide.database.unavailable', 'Unavailable on this platform')}
            </p>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!installed || !url || Boolean(busy)}
            onClick={() => void submit('test')}
          >
            <Plug />
            {busy === 'test'
              ? t('ide.database.testingConnection', 'Testing connection…')
              : t('ide.database.testConnection', 'Test connection')}
          </Button>
          {feedback && (
            <p
              role={feedback.error ? 'alert' : 'status'}
              className={
                feedback.error
                  ? 'wrap-anywhere text-xs text-destructive'
                  : 'wrap-anywhere text-xs text-muted-foreground'
              }
            >
              {feedback.text}
            </p>
          )}
        </div>
      </form>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={Boolean(busy)} onClick={onClose}>
          {t('common.cancel', 'Cancel')}
        </Button>
        <Button
          type="submit"
          form={formId}
          disabled={!driver || !url || !profileName || Boolean(busy)}
        >
          {t('ide.database.saveConnection', 'Save connection')}
        </Button>
      </DialogFooter>
    </DialogContent>
  )
}
