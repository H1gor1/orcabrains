import { useId } from 'react'
import { useTranslate } from '@/i18n/use-translate'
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
import { JavaLaunchFields } from '@/components/right-sidebar/services/JavaLaunchFields'
import type { RunConfigurationKind } from '@/components/right-sidebar/services/run-configuration-storage'
import type { EditorFormDraft } from './edit-configuration-draft'

function toRunConfigurationKind(value: string): RunConfigurationKind {
  switch (value) {
    case 'spring-boot':
    case 'java':
    case 'docker-compose':
    case 'node':
    case 'shell':
      return value
    default:
      return 'shell'
  }
}

export function EditConfigurationsForm({
  draft,
  error,
  nameInputRef,
  onChange,
  onSubmit
}: {
  draft: EditorFormDraft
  error: string
  nameInputRef: React.RefObject<HTMLInputElement | null>
  onChange: (updater: (prev: EditorFormDraft) => EditorFormDraft) => void
  onSubmit: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const formId = useId()

  return (
    <form
      id={formId}
      noValidate
      className="scrollbar-sleek min-h-0 flex-1 space-y-3 overflow-y-auto p-4"
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor={`${formId}-name`} variant="settings">
            {t('ide.services.name', 'Name')}
          </Label>
          <Input
            ref={nameInputRef}
            id={`${formId}-name`}
            density="compact"
            value={draft.name}
            required
            onChange={(event) => onChange((prev) => ({ ...prev, name: event.target.value }))}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${formId}-kind`} variant="settings">
            {t('ide.services.configurationType', 'Configuration type')}
          </Label>
          <Select
            value={draft.kind}
            onValueChange={(value) =>
              onChange((prev) => ({ ...prev, kind: toRunConfigurationKind(value) }))
            }
          >
            <SelectTrigger id={`${formId}-kind`} size="xs" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="spring-boot">
                {t('ide.toolbar.kindSpringBoot', 'Spring Boot')}
              </SelectItem>
              <SelectItem value="java">
                {t('ide.services.javaApplication', 'Java Application')}
              </SelectItem>
              <SelectItem value="docker-compose">
                {t('ide.toolbar.kindDockerCompose', 'Docker Compose')}
              </SelectItem>
              <SelectItem value="node">{t('ide.debug.nodeRuntimeName', 'Node.js')}</SelectItem>
              <SelectItem value="shell">
                {t('ide.services.shellCommand', 'Shell Command')}
              </SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-1">
        <Label htmlFor={`${formId}-cwd`} variant="settings">
          {t('ide.services.cwd', 'Working directory')}
        </Label>
        <Input
          id={`${formId}-cwd`}
          density="compact"
          variant="code"
          placeholder="."
          value={draft.directory}
          onChange={(event) => onChange((prev) => ({ ...prev, directory: event.target.value }))}
        />
      </div>

      {(draft.kind === 'java' || draft.kind === 'spring-boot' || draft.kind === 'node') && (
        <div className="space-y-1">
          <Label htmlFor={`${formId}-runtime`} variant="settings">
            {draft.kind === 'node'
              ? t('ide.toolbar.nodeRuntimeOverride', 'Node.js runtime (optional)')
              : t('ide.toolbar.javaRuntimeOverride', 'JDK (optional)')}
          </Label>
          <Input
            id={`${formId}-runtime`}
            density="compact"
            variant="code"
            placeholder={
              draft.kind === 'node'
                ? t('ide.toolbar.nodeRuntimePlaceholder', 'Version or absolute executable path')
                : t(
                    'ide.toolbar.javaRuntimePlaceholder',
                    'Version, SDK name, or absolute JDK directory'
                  )
            }
            value={draft.runtimeVersion}
            aria-describedby={`${formId}-runtime-help`}
            onChange={(event) =>
              onChange((prev) => ({ ...prev, runtimeVersion: event.target.value }))
            }
          />
          <p id={`${formId}-runtime-help`} className="text-xs text-muted-foreground">
            {t('ide.toolbar.runtimeInheritsModule', 'Leave empty to use the module runtime.')}
          </p>
        </div>
      )}

      {(draft.kind === 'java' || draft.kind === 'spring-boot') && (
        <>
          <JavaLaunchFields
            draft={draft.javaDraft}
            showJavaHome={false}
            onChange={(javaDraft) => onChange((prev) => ({ ...prev, javaDraft }))}
          />
          <div className="space-y-1">
            <Label htmlFor={`${formId}-java-cmd`} variant="settings">
              {t('ide.services.optionalCommand', 'Shell command (optional)')}
            </Label>
            <Input
              id={`${formId}-java-cmd`}
              density="compact"
              variant="code"
              placeholder={t('ide.toolbar.javaCommandExample', 'mvn spring-boot:run')}
              value={draft.command}
              onChange={(event) => onChange((prev) => ({ ...prev, command: event.target.value }))}
            />
          </div>
        </>
      )}

      {draft.kind === 'docker-compose' && (
        <>
          <div className="space-y-1">
            <Label htmlFor={`${formId}-compose-file`} variant="settings">
              {t('ide.toolbar.composeFile', 'Compose file')}
            </Label>
            <Input
              id={`${formId}-compose-file`}
              density="compact"
              variant="code"
              placeholder={t('ide.toolbar.composeFileExample', 'docker-compose.yml')}
              value={draft.composeFile}
              required
              onChange={(event) =>
                onChange((prev) => ({ ...prev, composeFile: event.target.value }))
              }
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor={`${formId}-compose-project`} variant="settings">
                {t('ide.toolbar.composeProject', 'Project name (optional)')}
              </Label>
              <Input
                id={`${formId}-compose-project`}
                density="compact"
                variant="code"
                value={draft.composeProject}
                onChange={(event) =>
                  onChange((prev) => ({ ...prev, composeProject: event.target.value }))
                }
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor={`${formId}-compose-service`} variant="settings">
                {t('ide.toolbar.composeService', 'Service (optional)')}
              </Label>
              <Input
                id={`${formId}-compose-service`}
                density="compact"
                variant="code"
                value={draft.composeService}
                onChange={(event) =>
                  onChange((prev) => ({ ...prev, composeService: event.target.value }))
                }
              />
            </div>
          </div>
        </>
      )}

      {draft.kind === 'node' && (
        <>
          <div className="space-y-1">
            <Label htmlFor={`${formId}-node-entry`} variant="settings">
              {t('ide.debug.nodeScript', 'Node script')}
            </Label>
            <Input
              id={`${formId}-node-entry`}
              density="compact"
              variant="code"
              placeholder={t('ide.services.nodeScriptExample', 'apps/server/index.js')}
              value={draft.nodeEntry}
              onChange={(event) => onChange((prev) => ({ ...prev, nodeEntry: event.target.value }))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${formId}-node-args`} variant="settings">
              {t('ide.services.nodeArgs', 'Node arguments, one per line')}
            </Label>
            <Textarea
              id={`${formId}-node-args`}
              rows={2}
              variant="code"
              className="min-h-0"
              value={draft.nodeArgs}
              onChange={(event) => onChange((prev) => ({ ...prev, nodeArgs: event.target.value }))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${formId}-node-cmd`} variant="settings">
              {t('ide.services.optionalCommand', 'Shell command (optional)')}
            </Label>
            <Input
              id={`${formId}-node-cmd`}
              density="compact"
              variant="code"
              placeholder={t('ide.services.commandExample', 'npm run dev')}
              value={draft.command}
              onChange={(event) => onChange((prev) => ({ ...prev, command: event.target.value }))}
            />
          </div>
        </>
      )}

      {draft.kind === 'shell' && (
        <div className="space-y-1">
          <Label htmlFor={`${formId}-shell-cmd`} variant="settings">
            {t('ide.services.command', 'Shell command')}
          </Label>
          <Input
            id={`${formId}-shell-cmd`}
            density="compact"
            variant="code"
            placeholder={t('ide.services.commandExample', 'npm run dev')}
            value={draft.command}
            required
            onChange={(event) => onChange((prev) => ({ ...prev, command: event.target.value }))}
          />
        </div>
      )}

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </form>
  )
}
