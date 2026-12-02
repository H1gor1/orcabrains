import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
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
import { workspaceRelativeDirectory } from './project-manifests'
import type { RunConfiguration } from './run-configuration-storage'
import { JavaLaunchFields } from './JavaLaunchFields'
import { createJavaLaunchDraft, prepareJavaLaunch } from './java-launch-configuration'

export function RunConfigurationForm({
  configuration,
  javaAvailable,
  onSave,
  onCancel
}: {
  configuration: RunConfiguration
  javaAvailable: boolean
  onSave: (configuration: RunConfiguration) => void
  onCancel: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const firstInput = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState(configuration)
  const [javaMode, setJavaMode] = useState(Boolean(configuration.java))
  const [javaDraft, setJavaDraft] = useState(() => createJavaLaunchDraft(configuration.java))
  const [entry, setEntry] = useState(configuration.node?.entry ?? '')
  const [args, setArgs] = useState(configuration.node?.args.join('\n') ?? '')
  const [problem, setProblem] = useState('')
  const fields = [
    { key: 'name', label: t('ide.services.name', 'Name'), placeholder: '' },
    {
      key: 'command',
      label: javaMode
        ? t('ide.services.optionalCommand', 'Shell command (optional)')
        : t('ide.services.command', 'Shell command'),
      placeholder: t('ide.services.commandExample', 'npm run dev')
    },
    { key: 'directory', label: t('ide.services.cwd', 'Working directory'), placeholder: '.' }
  ] as const
  useEffect(() => {
    firstInput.current?.focus()
  }, [])

  return (
    <form
      className="space-y-2 rounded-md border p-3"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
          event.stopPropagation()
          onCancel()
        }
      }}
      onSubmit={(event) => {
        event.preventDefault()
        const directory = workspaceRelativeDirectory(draft.directory.trim())
        const script = entry.trim() ? workspaceRelativeDirectory(entry.trim()) : ''
        if (!draft.name.trim() || (!javaMode && !draft.command.trim()) || directory === null) {
          setProblem(
            javaMode
              ? t(
                  'ide.services.invalidJavaForm',
                  'Enter a name and a workspace-relative directory.'
                )
              : t(
                  'ide.services.invalidForm',
                  'Enter a name, a shell command, and a workspace-relative directory.'
                )
          )
          return
        }
        if (!javaMode && entry.trim() && !script) {
          setProblem(
            t(
              'ide.services.invalidNodeEntry',
              'Enter a Node script path relative to the workspace.'
            )
          )
          return
        }
        const next: RunConfiguration = {
          id: draft.id,
          name: draft.name.trim(),
          command: draft.command.trim(),
          directory
        }
        if (javaMode) {
          try {
            const { cwd: _cwd, ...target } = prepareJavaLaunch(javaDraft, directory, t)
            next.java = target
          } catch (error) {
            setProblem(error instanceof Error ? error.message : String(error))
            return
          }
        } else if (script) {
          next.node = { entry: script, args: args ? args.split('\n') : [] }
        }
        onSave(next)
      }}
    >
      {(javaAvailable || configuration.java) && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-type`} variant="settings">
            {t('ide.services.configurationType', 'Configuration type')}
          </Label>
          <Select
            value={javaMode ? 'java' : 'shell'}
            onValueChange={(value) => {
              setJavaMode(value === 'java')
              setProblem('')
            }}
          >
            <SelectTrigger id={`${id}-type`} size="xs" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="java">
                {t('ide.services.javaApplication', 'Java Application')}
              </SelectItem>
              <SelectItem value="shell">
                {t('ide.services.shellCommand', 'Shell Command')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}
      {fields.map(({ key, label, placeholder }) => (
        <div key={key} className="space-y-1">
          <Label htmlFor={`${id}-${key}`} variant="settings">
            {label}
          </Label>
          <Input
            ref={key === 'name' ? firstInput : undefined}
            id={`${id}-${key}`}
            placeholder={placeholder}
            value={draft[key]}
            required={key === 'name' || (key === 'command' && !javaMode)}
            aria-invalid={
              key === 'directory' &&
              Boolean(problem) &&
              workspaceRelativeDirectory(draft.directory.trim()) === null
            }
            density="compact"
            variant={key === 'name' ? 'default' : 'code'}
            onChange={(event) => {
              setProblem('')
              setDraft((previous) => ({ ...previous, [key]: event.target.value }))
            }}
          />
        </div>
      ))}
      {javaMode ? (
        <JavaLaunchFields
          draft={javaDraft}
          onChange={(value) => {
            setProblem('')
            setJavaDraft(value)
          }}
        />
      ) : (
        <div className="space-y-1">
          <Label htmlFor={`${id}-entry`} variant="settings">
            {t('ide.services.nodeScript', 'Node script (optional)')}
          </Label>
          <Input
            id={`${id}-entry`}
            placeholder={t('ide.services.nodeScriptExample', 'apps/server/index.js')}
            value={entry}
            density="compact"
            variant="code"
            onChange={(event) => setEntry(event.target.value)}
          />
        </div>
      )}
      {!javaMode && entry.trim() && (
        <div className="space-y-1">
          <Label htmlFor={`${id}-args`} variant="settings">
            {t('ide.services.nodeArgs', 'Node arguments, one per line')}
          </Label>
          <Textarea
            id={`${id}-args`}
            rows={2}
            value={args}
            variant="code"
            className="min-h-0"
            onChange={(event) => setArgs(event.target.value)}
          />
        </div>
      )}
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
      <div className="flex justify-end gap-1">
        <Button size="xs" variant="ghost" type="button" onClick={onCancel}>
          {t('ide.services.cancel', 'Cancel')}
        </Button>
        <Button size="xs" type="submit">
          {t('ide.services.save', 'Save')}
        </Button>
      </div>
    </form>
  )
}
