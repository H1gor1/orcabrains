import { useState } from 'react'
import { DockerSavedSeeds } from './DockerSavedSeeds'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import { useTranslate } from '@/i18n/use-translate'
import type {
  DockerIsolationApi,
  DockerIsolationTarget,
  DockerSeedCatalog,
  DockerSeedSelection,
  DockerSeedSource
} from '../../../../../shared/docker-isolation/docker-isolation-contract'

export function DockerSeedDialog({
  api,
  target,
  disabled,
  sourceOnly = false,
  file,
  onStart
}: {
  api: DockerIsolationApi
  target: DockerIsolationTarget
  disabled: boolean
  sourceOnly?: boolean
  file?: string
  onStart?: (seeds: DockerSeedSelection[]) => Promise<string | undefined>
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [catalog, setCatalog] = useState<DockerSeedCatalog>()
  const [sourceId, setSourceId] = useState('')
  const [targets, setTargets] = useState<string[]>([])
  const [selections, setSelections] = useState<DockerSeedSelection[]>([])
  const [pending, setPending] = useState<'load' | 'generate' | 'start'>()
  const [error, setError] = useState<string>()
  const source = catalog?.sources.find(({ id }) => id === sourceId)
  const busy = !!pending

  function selectSource(selected: DockerSeedSource | undefined): void {
    setSourceId(selected?.id ?? '')
    setTargets(selected?.mounts.map(({ target }) => target) ?? [])
  }

  async function load(): Promise<void> {
    setPending('load')
    setError(undefined)
    setCatalog(undefined)
    try {
      const data = await api.listSeeds(target)
      setCatalog(data)
      selectSource(data.sources[0])
      setSelections([])
    } catch (failure) {
      setError(readIpcErrorDetail(failure) ?? String(failure))
    }
    setPending(undefined)
  }

  async function generate(selected: DockerSeedSource): Promise<void> {
    setPending('generate')
    setError(undefined)
    try {
      const seed = await api.generateSeed({
        ...target,
        containerId: selected.id,
        targets,
        expectedRunning: selected.running
      })
      setCatalog(
        (current) =>
          current && {
            ...current,
            seeds: [seed, ...current.seeds.filter(({ id }) => id !== seed.id)]
          }
      )
    } catch (failure) {
      setError(readIpcErrorDetail(failure) ?? String(failure))
    }
    setPending(undefined)
  }

  async function start(): Promise<void> {
    if (!onStart || !selections.length) {
      return
    }
    setPending('start')
    setError(undefined)
    const failure = await onStart(
      selections.map(({ id, service }) => ({ id, service: service?.trim() || undefined }))
    ).catch((error: unknown) => readIpcErrorDetail(error) ?? String(error))
    setPending(undefined)
    if (failure) {
      setError(failure)
    } else {
      setOpen(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending === 'generate' || pending === 'start') {
          return
        }
        setOpen(next)
        if (next) {
          void load()
        }
      }}
    >
      <DialogTrigger asChild>
        <Button type="button" size="xs" variant="outline" disabled={disabled}>
          {t('ide.dockerSeeds.open', 'Volume seeds…')}
        </Button>
      </DialogTrigger>
      <DialogContent
        surface="security"
        size="form"
        showCloseButton
        scrollable
        busy={pending === 'generate' || pending === 'start'}
      >
        <DialogHeader>
          <DialogTitle>{t('ide.dockerSeeds.title', 'Docker volume seeds')}</DialogTitle>
          <DialogDescription>
            {t(
              'ide.dockerSeeds.description',
              'Save volumes from a local container and use a fresh copy when starting a Compose service.'
            )}
          </DialogDescription>
        </DialogHeader>
        {pending && (
          <p role="status" className="text-sm text-muted-foreground">
            {pending === 'load'
              ? t('ide.dockerSeeds.loading', 'Finding local containers and seeds…')
              : pending === 'start'
                ? t('ide.dockerIsolation.starting', 'Starting Compose…')
                : t(
                    'ide.dockerSeeds.generating',
                    'Creating seed and restoring the source container’s previous state…'
                  )}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm wrap-anywhere text-destructive">
            {error}
          </p>
        )}
        {catalog && (
          <>
            <section className="min-w-0 space-y-2">
              <h3 className="text-sm font-medium">
                {t('ide.dockerSeeds.source', 'Source container')}
              </h3>
              {catalog.sources.length ? (
                <Select
                  value={sourceId}
                  disabled={busy}
                  onValueChange={(id) =>
                    selectSource(catalog.sources.find((entry) => entry.id === id))
                  }
                >
                  <SelectTrigger
                    className="max-w-full"
                    aria-label={t('ide.dockerSeeds.source', 'Source container')}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {catalog.sources.map((entry) => (
                      <SelectItem key={entry.id} value={entry.id}>
                        {entry.primary
                          ? t('ide.dockerSeeds.primarySource', '{{name}} (primary checkout)', {
                              name: entry.name
                            })
                          : entry.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {t(
                    'ide.dockerSeeds.noSources',
                    'No local containers with eligible Docker volumes were found.'
                  )}
                </p>
              )}
              {source && (
                <>
                  <fieldset className="space-y-1" disabled={busy}>
                    <legend className="text-xs text-muted-foreground">
                      {t('ide.dockerSeeds.volumeSelection', 'Volumes to copy')}
                    </legend>
                    {source.mounts.map((mount) => (
                      <label key={mount.target} className="flex items-center gap-2 text-sm">
                        <Checkbox
                          checked={targets.includes(mount.target)}
                          disabled={busy}
                          onCheckedChange={(checked) =>
                            setTargets((before) =>
                              checked === true
                                ? [...before, mount.target]
                                : before.filter((path) => path !== mount.target)
                            )
                          }
                        />
                        <span className="break-all font-mono">{mount.target}</span>
                        {mount.anonymous && (
                          <span className="text-xs text-muted-foreground">
                            {t('ide.dockerSeeds.anonymousOptional', 'Optional on restore')}
                          </span>
                        )}
                      </label>
                    ))}
                  </fieldset>
                  <p className="wrap-anywhere text-sm text-muted-foreground">
                    {source.running
                      ? t(
                          'ide.dockerSeeds.runningSource',
                          'Generating this seed will stop {{name}} while its volumes are copied, then start it again.',
                          { name: source.name }
                        )
                      : t(
                          'ide.dockerSeeds.stoppedSource',
                          '{{name}} is stopped and will stay stopped after the copy.',
                          { name: source.name }
                        )}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    disabled={busy || !targets.length}
                    onClick={() => void generate(source)}
                  >
                    {catalog.seeds.some(({ name }) => name === source.name)
                      ? t('ide.dockerSeeds.update', 'Update seed')
                      : t('ide.dockerSeeds.generate', 'Generate seed')}
                  </Button>
                </>
              )}
            </section>
            {catalog.seeds.length > 0 && (
              <DockerSavedSeeds
                seeds={catalog.seeds}
                selections={selections}
                onChange={setSelections}
                disabled={busy || disabled}
                file={file}
                sourceOnly={sourceOnly}
                onStart={onStart ? () => void start() : undefined}
              />
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
