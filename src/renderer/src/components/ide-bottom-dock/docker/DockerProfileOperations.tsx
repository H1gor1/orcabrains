import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { DockerIsolationStatus } from '../../../../../shared/docker-isolation/docker-isolation-contract'

type DatabaseChoices = NonNullable<DockerIsolationStatus['databases']>

function DockerDatabaseChoices({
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
  const autoSave = !database.projectFile

  function selectDatabase(id: string, group: string): void {
    const groupIds = database.choices.filter((item) => item.group === group).map((item) => item.id)
    const others = selection.filter((item) => !groupIds.includes(item))
    const next = selection.includes(id) ? others : [...others, id]
    setSelection(next)
    const choices = database.choices.filter((item) => next.includes(item.id))
    const groups = new Set(choices.map((item) => item.group))
    if (
      autoSave &&
      choices.length &&
      choices.every((item) => !item.requiresGroup || groups.has(item.requiresGroup))
    ) {
      onSave(next)
    }
  }
  return (
    <section className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        {database.choices.map(({ id, name, group }) => (
          <Button
            key={id}
            type="button"
            size="xs"
            variant={selected.has(id) ? 'secondary' : 'outline'}
            aria-pressed={selected.has(id)}
            disabled={busy}
            onClick={() => selectDatabase(id, group)}
          >
            {name}
          </Button>
        ))}
        {!autoSave && (
          <Button
            type="button"
            size="xs"
            disabled={busy || !selection.length}
            onClick={() => onSave(selection)}
          >
            {t('ide.dockerIsolation.saveDatabases', 'Save selection')}
          </Button>
        )}
      </div>
    </section>
  )
}

export function DockerDatabaseSettings({
  database,
  detected,
  busy,
  stacksPresent,
  onSave
}: {
  database: DatabaseChoices
  detected?: DockerIsolationStatus['detectedDatabases']
  busy: boolean
  stacksPresent: boolean
  onSave: (ids: string[]) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [open, setOpen] = useState(!database.projectFile)
  const databases = t('ide.dockerIsolation.databases', 'Databases')
  const selected = database.choices
    .filter(({ id }) => database.selected.includes(id))
    .map(({ name }) => name)
  return (
    <section className="space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs text-muted-foreground">
          {detected
            ? detected.names.length
              ? t(
                  'ide.dockerIsolation.detectedDatabases',
                  'Database options for the next start · {{file}} · {{names}}',
                  {
                    file: detected.manifest,
                    names: detected.names.join(', ')
                  }
                )
              : t(
                  'ide.dockerIsolation.noDetectedDatabases',
                  'No profile databases matched {{file}}',
                  { file: detected.manifest }
                )
            : selected.length
              ? t('ide.dockerIsolation.savedDatabases', 'Database selection · {{names}}', {
                  names: selected.join(', ')
                })
              : databases}
        </p>
        {database.projectFile && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={busy}
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {t('ide.dockerIsolation.changeDatabases', 'Change databases')}
          </Button>
        )}
        {database.override && database.projectFile && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            disabled={busy || stacksPresent}
            onClick={() => onSave([])}
          >
            {t('ide.dockerIsolation.useProjectDatabases', 'Use project file')}
          </Button>
        )}
      </div>
      {detected?.error && (
        <p role="alert" className="text-xs text-destructive">
          {detected.error}
        </p>
      )}
      {!database.projectFile && !database.selected.length && (
        <p className="text-xs text-muted-foreground">
          {t(
            'ide.dockerIsolation.selectDatabasesFirst',
            'Select a valid database combination to start the isolated environment or restore volume seeds.'
          )}
        </p>
      )}
      {(open || database.override) && (
        <p className="text-xs text-muted-foreground">
          {t(
            'ide.dockerIsolation.databaseSeedHint',
            'A new database combination starts with empty volumes. To reuse data, choose Volume seeds… before starting the database stack.'
          )}
        </p>
      )}
      {stacksPresent && (open || database.override) && (
        <p className="text-xs text-muted-foreground">
          {t(
            'ide.dockerIsolation.stopBeforeDatabaseChange',
            'Stop the isolated stacks before saving a database change.'
          )}
        </p>
      )}
      {open && (
        <DockerDatabaseChoices database={database} busy={busy || stacksPresent} onSave={onSave} />
      )}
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
