import { ChevronRight, CodeXml, Loader2 } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import type { IntelliJRunField } from './intellij-run-configuration-edit'
import type { useProjectRunConfigurationEditor } from './use-project-run-configuration-editor'

export function ProjectRunConfigurationForm({
  path,
  unavailable,
  editor,
  onOpenFile,
  onSubmit
}: {
  path: string
  unavailable?: string
  editor: ReturnType<typeof useProjectRunConfigurationEditor>
  onOpenFile: () => void
  onSubmit: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const form = editor.form
  const sections = [
    { key: 'general', title: t('ide.runEditor.general', 'General') },
    { key: 'target', title: t('ide.runEditor.target', 'Target') },
    { key: 'launch', title: t('ide.runEditor.launch', 'Launch options') },
    { key: 'environment', title: t('ide.runEditor.environment', 'Environment') },
    { key: 'advanced', title: t('ide.runEditor.advanced', 'Advanced options') }
  ] as const

  return (
    <form
      className="scrollbar-sleek min-h-0 flex-1 divide-y divide-border overflow-y-auto"
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-medium">
            {form?.typeLabel ?? t('ide.runEditor.projectConfiguration', 'Project configuration')}
          </p>
          <p className="break-all font-mono text-xs text-muted-foreground">{path}</p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="xs"
          disabled={editor.saving}
          onClick={onOpenFile}
        >
          <CodeXml />
          {t('ide.runEditor.openXml', 'Open XML')}
        </Button>
      </div>
      {!editor.editable && (
        <p className="px-4 py-3 text-xs text-muted-foreground">
          {t('ide.runEditor.personalFile', 'Edit this personal configuration in its XML file.')}
        </p>
      )}
      {editor.editable && !form && !editor.error && (
        <p
          role="status"
          className="flex items-center gap-2 px-4 py-3 text-xs text-muted-foreground"
        >
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
          {t('ide.runEditor.loading', 'Loading configuration…')}
        </p>
      )}
      {form &&
        sections.map(({ key, title }) => {
          const fields = form.fields.filter((field) => field.section === key)
          if (!fields.length) {
            return null
          }
          return (
            <Collapsible key={key} defaultOpen={key !== 'advanced' && key !== 'environment'}>
              <div className="px-2">
                <CollapsibleTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="group w-full justify-start"
                  >
                    <ChevronRight className="group-data-[state=open]:rotate-90" />
                    {title}
                  </Button>
                </CollapsibleTrigger>
              </div>
              <CollapsibleContent>
                <div className="grid gap-3 px-4 pt-1 pb-4 sm:grid-cols-2">
                  {fields.map((field) => (
                    <ProjectRunConfigurationField
                      key={field.key}
                      field={field}
                      value={editor.values[field.key] ?? field.value}
                      disabled={editor.saving}
                      onChange={(value) => editor.change(field.key, value)}
                    />
                  ))}
                </div>
              </CollapsibleContent>
            </Collapsible>
          )
        })}
      {(editor.error || unavailable) && (
        <div className="space-y-2 px-4 py-3">
          <p
            role={editor.error ? 'alert' : undefined}
            className="break-words text-xs text-destructive"
          >
            {editor.error || unavailable}
          </p>
          {editor.error && (
            <Button type="button" variant="outline" size="xs" onClick={editor.reload}>
              {t('ide.runEditor.reload', 'Reload from disk')}
            </Button>
          )}
        </div>
      )}
    </form>
  )
}

function ProjectRunConfigurationField({
  field,
  value,
  disabled,
  onChange
}: {
  field: IntelliJRunField
  value: string
  disabled: boolean
  onChange: (value: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const [revealed, setRevealed] = useState(false)
  const label = t(`ide.runEditor.fields.${field.key}`, field.label)
  const options = field.options
  return (
    <div className={field.multiline ? 'space-y-1 sm:col-span-2' : 'space-y-1'}>
      <Label htmlFor={id} variant="settings">
        {label}
      </Label>
      {field.sensitive && !revealed ? (
        <div>
          <Button
            id={id}
            type="button"
            size="xs"
            variant="outline"
            disabled={disabled}
            onClick={() => setRevealed(true)}
          >
            {t('ide.runEditor.revealEnvironment', 'Reveal and edit variables')}
          </Button>
        </div>
      ) : options?.length ? (
        <Select
          value={String(options.indexOf(value))}
          disabled={disabled}
          onValueChange={(index) => onChange(options[Number(index)])}
        >
          <SelectTrigger id={id} size="xs" className="w-full">
            <SelectValue placeholder={t('ide.runEditor.selectOption', 'Select an option')} />
          </SelectTrigger>
          <SelectContent>
            {options.map((option, index) => (
              <SelectItem key={option} value={String(index)}>
                {option
                  ? t(`ide.runEditor.options.${option}`, option)
                  : t('ide.runEditor.defaultOption', 'Default')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : field.multiline ? (
        <Textarea
          id={id}
          value={value}
          disabled={disabled}
          rows={3}
          variant="code"
          onChange={(event) => onChange(event.target.value)}
          spellCheck={false}
        />
      ) : (
        <Input
          id={id}
          value={value}
          disabled={disabled}
          density="compact"
          variant={field.section === 'general' ? 'default' : 'code'}
          onChange={(event) => onChange(event.target.value)}
          spellCheck={false}
        />
      )}
    </div>
  )
}
