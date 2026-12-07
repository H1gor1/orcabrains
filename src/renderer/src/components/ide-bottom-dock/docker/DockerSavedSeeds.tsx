import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import type {
  DockerSeedSelection,
  DockerVolumeSeed
} from '../../../../../shared/docker-isolation/docker-isolation-contract'

export function DockerSavedSeeds({
  seeds,
  selections,
  onChange,
  disabled,
  file,
  sourceOnly,
  onStart
}: {
  seeds: DockerVolumeSeed[]
  selections: DockerSeedSelection[]
  onChange: (selections: DockerSeedSelection[]) => void
  disabled: boolean
  file?: string
  sourceOnly: boolean
  onStart?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <fieldset className="min-w-0 space-y-2 border-t border-border pt-3" disabled={disabled}>
      <legend className="text-sm font-medium">{t('ide.dockerSeeds.saved', 'Saved seeds')}</legend>
      <ul className="divide-y divide-border">
        {seeds.map((seed) => {
          const selected = selections.find(({ id }) => id === seed.id)
          return (
            <li key={seed.id} className="min-w-0 space-y-2 py-2">
              <label className="flex items-start gap-2 text-sm">
                {onStart && (
                  <Checkbox
                    checked={Boolean(selected)}
                    onCheckedChange={(checked) =>
                      onChange(
                        checked === true
                          ? [...selections, { id: seed.id }]
                          : selections.filter(({ id }) => id !== seed.id)
                      )
                    }
                  />
                )}
                <span className="min-w-0 wrap-anywhere">
                  {seed.name}
                  <span className="block break-all font-mono text-xs text-muted-foreground">
                    {seed.targets.join(', ')}
                  </span>
                </span>
              </label>
              {onStart && selected && (
                <label className="block space-y-1 pl-6 text-xs text-muted-foreground">
                  <span>{t('ide.dockerSeeds.service', 'Destination service (optional)')}</span>
                  <Input
                    value={selected.service ?? ''}
                    aria-label={t(
                      'ide.dockerSeeds.serviceForSeed',
                      'Destination service for {{seed}}',
                      { seed: seed.name }
                    )}
                    onChange={(event) => {
                      const service = event.target.value
                      onChange(
                        selections.map((item) =>
                          item.id === seed.id ? { ...item, service } : item
                        )
                      )
                    }}
                  />
                </label>
              )}
            </li>
          )
        })}
      </ul>
      {onStart && file ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!selections.length}
          onClick={onStart}
        >
          {t('ide.dockerSeeds.start', 'Start {{file}} with selected seeds', { file })}
        </Button>
      ) : !sourceOnly ? (
        <p className="text-sm text-muted-foreground">
          {t(
            'ide.dockerSeeds.startUnavailable',
            'Enable isolation and select a stopped Compose stack with fresh volumes to use a seed.'
          )}
        </p>
      ) : null}
    </fieldset>
  )
}
