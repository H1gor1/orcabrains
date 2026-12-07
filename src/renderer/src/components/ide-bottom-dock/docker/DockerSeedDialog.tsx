import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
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
  onStart?: (seedId: string, service?: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [catalog, setCatalog] = useState<DockerSeedCatalog>()
  const [sourceId, setSourceId] = useState('')
  const [targets, setTargets] = useState<string[]>([])
  const [seedId, setSeedId] = useState('')
  const [service, setService] = useState('')
  const [pending, setPending] = useState<'load' | 'generate'>()
  const [error, setError] = useState<string>()
  const source = catalog?.sources.find(({ id }) => id === sourceId)
  const selectedSeed = catalog?.seeds.find(({ id }) => id === seedId)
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
      setSeedId(data.seeds[0]?.id ?? '')
      setService('')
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
      setSeedId(seed.id)
    } catch (failure) {
      setError(readIpcErrorDetail(failure) ?? String(failure))
    }
    setPending(undefined)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending === 'generate') {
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
        busy={pending === 'generate'}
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
            <section className="space-y-2">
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
                  <SelectTrigger aria-label={t('ide.dockerSeeds.source', 'Source container')}>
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
                      </label>
                    ))}
                  </fieldset>
                  <p className="text-sm text-muted-foreground">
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
              <section className="space-y-2 border-t border-border pt-3">
                <h3 className="text-sm font-medium">{t('ide.dockerSeeds.saved', 'Saved seeds')}</h3>
                <Select value={seedId} onValueChange={setSeedId} disabled={busy}>
                  <SelectTrigger aria-label={t('ide.dockerSeeds.saved', 'Saved seeds')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {catalog.seeds.map((seed) => (
                      <SelectItem key={seed.id} value={seed.id}>
                        {seed.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {selectedSeed && (
                  <p className="break-all font-mono text-xs text-muted-foreground">
                    {selectedSeed.targets.join(', ')}
                  </p>
                )}
                {file && onStart ? (
                  <>
                    <label className="block space-y-1 text-xs text-muted-foreground">
                      <span>{t('ide.dockerSeeds.service', 'Destination service (optional)')}</span>
                      <Input
                        value={service}
                        onChange={(event) => setService(event.target.value)}
                        disabled={busy}
                      />
                    </label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy || !selectedSeed}
                      onClick={() => {
                        setOpen(false)
                        onStart(seedId, service.trim() || undefined)
                      }}
                    >
                      {t('ide.dockerSeeds.start', 'Start {{file}} with seed', { file })}
                    </Button>
                  </>
                ) : sourceOnly ? null : (
                  <p className="text-sm text-muted-foreground">
                    {t(
                      'ide.dockerSeeds.startUnavailable',
                      'Enable isolation and select a stopped Compose stack with fresh volumes to use a seed.'
                    )}
                  </p>
                )}
              </section>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
