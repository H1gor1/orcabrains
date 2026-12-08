import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { DockerIsolationStatus } from '../../../../../shared/docker-isolation/docker-isolation-contract'

type DatabaseChoices = NonNullable<DockerIsolationStatus['databases']>

export function DockerDatabaseChoices({
  database,
  busy,
  onSave
}: {
  database: DatabaseChoices
  busy: boolean
  onSave: (ids: string[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [selection, setSelection] = useState(database.selected)
  const selected = new Set(selection)
  return (
    <section className="space-y-1.5">
      <h3 className="text-xs font-medium">{t('ide.dockerIsolation.databases', 'Databases')}</h3>
      <div className="flex flex-wrap items-center gap-2">
        {database.choices.map(({ id, name, group }) => (
          <Button
            key={id}
            type="button"
            size="xs"
            variant={selected.has(id) ? 'secondary' : 'outline'}
            aria-pressed={selected.has(id)}
            disabled={busy}
            onClick={() =>
              setSelection((previous) => {
                const groupIds = database.choices
                  .filter((item) => item.group === group)
                  .map((item) => item.id)
                const others = previous.filter((item) => !groupIds.includes(item))
                return previous.includes(id) ? others : [...others, id]
              })
            }
          >
            {name}
          </Button>
        ))}
        <Button
          type="button"
          size="xs"
          disabled={busy || !selection.length}
          onClick={() => onSave(selection)}
        >
          {t('ide.dockerIsolation.saveDatabases', 'Save selection')}
        </Button>
      </div>
    </section>
  )
}

export function DockerProfileActions({
  actions,
  busy,
  onAction
}: {
  actions: DockerIsolationStatus['profileActions']
  busy: boolean
  onAction: (id: string) => Promise<string | undefined>
}): React.JSX.Element {
  const t = useTranslate()
  const [completed, setCompleted] = useState<string>()
  return (
    <section className="space-y-1.5">
      <h3 className="text-xs font-medium">
        {t('ide.dockerIsolation.profileActions', 'Profile actions')}
      </h3>
      <div className="flex flex-wrap items-center gap-2">
        {actions.map(({ id, name, available }) => (
          <Button
            key={id}
            type="button"
            size="xs"
            variant="outline"
            disabled={busy || !available}
            onClick={() => {
              setCompleted(undefined)
              void onAction(id).then((failure) => {
                if (!failure) {
                  setCompleted(name)
                }
              })
            }}
          >
            {name}
          </Button>
        ))}
      </div>
      {completed && (
        <p role="status" className="text-xs text-muted-foreground">
          {t('ide.dockerIsolation.actionCompleted', '{{name}} completed', { name: completed })}
        </p>
      )}
    </section>
  )
}
