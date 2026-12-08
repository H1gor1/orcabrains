import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import type { DockerIsolationStatus } from '../../../../../shared/docker-isolation/docker-isolation-contract'

export function DockerProfiles({
  status,
  busy,
  onChange
}: {
  status: DockerIsolationStatus
  busy: boolean
  onChange: (action: 'select' | 'import' | 'export' | 'restore', selection?: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const health = {
    checking: t('ide.dockerIsolation.healthChecking', 'Waiting for the health check…'),
    up: t('ide.dockerIsolation.healthUp', 'Health check passed'),
    timeout: t('ide.dockerIsolation.healthTimeout', 'Health check timed out'),
    unavailable: t('ide.dockerIsolation.healthUnavailable', 'Health check URL unavailable')
  }
  const title = t('ide.dockerIsolation.profile', 'Docker profile')
  return (
    <section className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={status.profileSelection}
          onValueChange={(value) => onChange('select', value)}
          disabled={busy}
        >
          <SelectTrigger size="xs" className="max-w-full" aria-label={title}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent position="popper">
            <SelectItem value="auto">
              {status.activeProfile
                ? t('ide.dockerIsolation.profileAutoActive', 'Automatic · {{name}}', {
                    name: status.activeProfile
                  })
                : t('ide.dockerIsolation.profileAuto', 'Automatic')}
            </SelectItem>
            <SelectItem value="none">
              {t('ide.dockerIsolation.profileNone', 'No profile')}
            </SelectItem>
            {status.profiles.map(({ key, name }) => (
              <SelectItem key={key} value={key}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={busy}
          onClick={() => onChange('import')}
        >
          {t('ide.dockerIsolation.profileImport', 'Import JSON')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={busy || !status.activeProfile}
          onClick={() => onChange('export')}
        >
          {t('ide.dockerIsolation.profileExport', 'Export JSON')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          disabled={busy || status.profileSelection === 'auto'}
          onClick={() => onChange('restore')}
        >
          {t('ide.dockerIsolation.profileRestore', 'Restore default')}
        </Button>
      </div>
      {status.enabled && !status.primary && status.detectedDatabases && (
        <p className="text-xs text-muted-foreground">
          {status.detectedDatabases.names.length
            ? t(
                'ide.dockerIsolation.detectedDatabases',
                'Database options for the next start · {{file}} · {{names}}',
                {
                  file: status.detectedDatabases.manifest,
                  names: status.detectedDatabases.names.join(', ')
                }
              )
            : t(
                'ide.dockerIsolation.noDetectedDatabases',
                'No profile databases matched {{file}}',
                {
                  file: status.detectedDatabases.manifest
                }
              )}
        </p>
      )}
      {status.enabled && !status.primary && status.detectedDatabases?.error && (
        <p role="alert" className="text-xs text-destructive">
          {status.detectedDatabases.error}
        </p>
      )}
      {status.health && (
        <p role="status" className="text-xs text-muted-foreground">
          {health[status.health]}
        </p>
      )}
      {status.ideEnv && (
        <p className="text-xs text-muted-foreground">
          {t('ide.dockerIsolation.profileIdeEnv', 'IDE environment · {{file}}', {
            file: status.ideEnv
          })}
        </p>
      )}
      {status.ideEnvError && (
        <p role="alert" className="text-xs text-destructive">
          {status.ideEnvError}
        </p>
      )}
    </section>
  )
}
