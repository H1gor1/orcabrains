import { useMemo } from 'react'
import { Copy, FileCode2, Minus, Plus } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import {
  createJavaLaunchDraft,
  javaModuleTarget
} from '@/components/right-sidebar/services/java-launch-configuration'
import type { WorkspaceProjectModule } from '@/components/right-sidebar/services/service-workspace'
import {
  inferRunConfigurationKind,
  RUN_CONFIGURATION_KINDS,
  type RunConfiguration,
  type RunConfigurationKind
} from '@/components/right-sidebar/services/run-configuration-storage'
import type { DetectedComposeFile } from './compose-discovery'
import type { EditorFormDraft } from './edit-configuration-draft'
import { getIntelliJRunConfigurationTypeLabel } from './intellij-run-configuration-edit'
import { getRunConfigurationKindLabel, RunConfigurationIcon } from './RunConfigurationIcon'

export function EditConfigurationsSidebar({
  configurations,
  draft,
  selectedProjectFileId,
  detectedModules,
  detectedCompose,
  onSelectExisting,
  onCreateNew,
  onRemoveSelected,
  onDuplicate
}: {
  configurations: RunConfiguration[]
  draft: EditorFormDraft | null
  selectedProjectFileId: string | null
  detectedModules: WorkspaceProjectModule[]
  detectedCompose: DetectedComposeFile[]
  onSelectExisting: (config: RunConfiguration) => void
  onCreateNew: (kind: RunConfigurationKind, customDraft?: Partial<EditorFormDraft>) => void
  onRemoveSelected: () => void
  onDuplicate: () => void
}): React.JSX.Element {
  const t = useTranslate()

  const groupedConfigurations = useMemo(() => {
    const groups = new Map<string, { label: string; items: RunConfiguration[] }>()
    for (const kind of RUN_CONFIGURATION_KINDS) {
      groups.set(kind, { label: getRunConfigurationKindLabel(kind), items: [] })
    }
    for (const config of configurations) {
      const key = config.projectFile?.type ?? inferRunConfigurationKind(config)
      const group = groups.get(key)
      if (group) {
        group.items.push(config)
      } else {
        groups.set(key, { label: getIntelliJRunConfigurationTypeLabel(key), items: [config] })
      }
    }
    return Array.from(groups.entries()).filter(([, group]) => group.items.length > 0)
  }, [configurations])

  return (
    <aside className="flex max-h-40 w-full shrink-0 flex-col border-b border-border sm:max-h-none sm:w-64 sm:border-r sm:border-b-0">
      <div className="flex h-8 shrink-0 items-center gap-1 border-b border-border px-2">
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t('ide.toolbar.addConfiguration', 'Add Configuration')}
                >
                  <Plus />
                </Button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent side="bottom">
              {t('ide.toolbar.addConfiguration', 'Add Configuration')}
            </TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="start">
            <DropdownMenuItem onSelect={() => onCreateNew('spring-boot')}>
              <RunConfigurationIcon kind="spring-boot" />
              {t('ide.toolbar.kindSpringBoot', 'Spring Boot')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onCreateNew('java')}>
              <RunConfigurationIcon kind="java" />
              {t('ide.services.javaApplication', 'Java Application')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onCreateNew('docker-compose')}>
              <RunConfigurationIcon kind="docker-compose" />
              {t('ide.toolbar.kindDockerCompose', 'Docker Compose')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onCreateNew('node')}>
              <RunConfigurationIcon kind="node" />
              {t('ide.debug.nodeRuntimeName', 'Node.js')}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => onCreateNew('shell')}>
              <RunConfigurationIcon kind="shell" />
              {t('ide.services.shellCommand', 'Shell Command')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={!draft}
              onClick={onRemoveSelected}
              aria-label={t('ide.toolbar.removeConfiguration', 'Remove configuration')}
            >
              <Minus />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {t('ide.toolbar.removeConfiguration', 'Remove configuration')}
          </TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              disabled={!draft}
              onClick={onDuplicate}
              aria-label={t('ide.runEditor.duplicate', 'Duplicate configuration')}
            >
              <Copy />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom">
            {t('ide.runEditor.duplicate', 'Duplicate configuration')}
          </TooltipContent>
        </Tooltip>
      </div>

      <div className="scrollbar-sleek min-h-0 flex-1 space-y-3 overflow-y-auto p-2">
        {draft?.isNew && (
          <div>
            <div className="px-2 pb-1 text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
              {t('ide.toolbar.unsavedDraft', 'New configuration')}
            </div>
            <button
              type="button"
              data-current="true"
              className="flex w-full items-center gap-2 rounded-md bg-accent px-2 py-1.5 text-left text-xs font-medium text-accent-foreground"
            >
              <RunConfigurationIcon kind={draft.kind} />
              <span className="truncate">
                {draft.name || t('ide.toolbar.untitled', 'Untitled')}
              </span>
            </button>
          </div>
        )}

        {groupedConfigurations.map(([key, { label, items }]) => (
          <div key={key}>
            <div className="px-2 pb-1 text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
              {label}
            </div>
            <ul className="space-y-0.5">
              {items.map((config) => {
                const selected =
                  selectedProjectFileId === config.id || (!draft?.isNew && draft?.id === config.id)
                return (
                  <li key={config.id}>
                    <button
                      type="button"
                      data-current={selected ? 'true' : undefined}
                      onClick={() => onSelectExisting(config)}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors',
                        selected
                          ? 'bg-accent font-medium text-accent-foreground'
                          : 'text-foreground hover:bg-accent/60'
                      )}
                    >
                      <RunConfigurationIcon kind={inferRunConfigurationKind(config)} />
                      <span className="min-w-0 flex-1 truncate">{config.name}</span>
                      {config.projectFile && (
                        <FileCode2
                          className="size-3.5 shrink-0 text-muted-foreground"
                          aria-hidden
                        />
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        ))}

        {configurations.length === 0 && !draft?.isNew && (
          <p className="px-2 py-2 text-xs text-muted-foreground">
            {t('ide.toolbar.emptyConfigsHint', 'Use + above or pick a detected module below.')}
          </p>
        )}

        {(detectedCompose.length > 0 || detectedModules.length > 0) && (
          <div className="border-t border-border pt-2">
            <div className="px-2 pb-1 text-2xs font-semibold tracking-wider uppercase text-muted-foreground">
              {t('ide.toolbar.detectedInWorkspace', 'Detected in workspace')}
            </div>
            <ul className="space-y-0.5">
              {detectedCompose.map((item) => (
                <li key={`compose:${item.file}`}>
                  <button
                    type="button"
                    onClick={() =>
                      onCreateNew('docker-compose', {
                        name: item.name,
                        composeFile: item.file,
                        composeProject: item.project ?? ''
                      })
                    }
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <RunConfigurationIcon kind="docker-compose" />
                    <span className="truncate">{item.file}</span>
                  </button>
                </li>
              ))}
              {detectedModules.map((mod) => {
                if (mod.kind === 'JavaScript' || mod.kind === 'IntelliJ') {
                  const defaultScript = mod.commands[0]
                  const kind = mod.kind === 'JavaScript' ? 'node' : 'shell'
                  return (
                    <li key={`${mod.kind}:${mod.directory}:${mod.name}`}>
                      <button
                        type="button"
                        onClick={() =>
                          onCreateNew(defaultScript ? 'shell' : kind, {
                            name: defaultScript ? `${mod.name}: ${defaultScript.name}` : mod.name,
                            directory: mod.directory,
                            command: defaultScript?.command ?? ''
                          })
                        }
                        className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                      >
                        <RunConfigurationIcon kind={kind} />
                        <span className="truncate">
                          {mod.name} ({mod.directory || '.'})
                        </span>
                      </button>
                    </li>
                  )
                }
                return (
                  <li key={`jvm:${mod.kind}:${mod.directory}:${mod.name}`}>
                    <button
                      type="button"
                      onClick={() =>
                        onCreateNew('spring-boot', {
                          name: mod.name,
                          directory: mod.directory,
                          javaDraft: createJavaLaunchDraft(
                            javaModuleTarget(mod.kind === 'Maven' ? 'Maven' : 'Gradle')
                          )
                        })
                      }
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                    >
                      <RunConfigurationIcon kind="spring-boot" />
                      <span className="truncate">
                        {mod.name} ({mod.kind})
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </div>
    </aside>
  )
}
