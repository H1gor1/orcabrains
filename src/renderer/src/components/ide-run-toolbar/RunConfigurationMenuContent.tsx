import { useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  Pencil,
  Play,
  RotateCw,
  SlidersHorizontal,
  Square
} from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  inferRunConfigurationKind,
  type RunConfiguration
} from '@/components/right-sidebar/services/run-configuration-storage'
import {
  runServiceConfiguration,
  serviceRunIsActive,
  serviceRunKey,
  stopServiceRun,
  useServiceRuns
} from '@/components/right-sidebar/services/run-service-configuration'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import {
  EMPTY_COMPOSE_STACKS,
  isComposeConfigurationRunning,
  useDockerComposeStore
} from './docker-compose-state'
import {
  rerunServiceConfiguration,
  stopDockerComposeConfiguration
} from './run-configuration-execution'
import type { ActiveEditorFile } from './run-configuration-launch-command'
import { CURRENT_FILE_CONFIGURATION_ID } from './run-configuration-store'
import { RunConfigurationIcon } from './RunConfigurationIcon'

export type ToolbarGroup = {
  id: string
  items: RunConfiguration[]
}

export function RunConfigurationMenuContent({
  workspace,
  configurations,
  recentConfigurations,
  groupedConfigurations,
  selectedConfigurationId,
  isCurrentFileSelected,
  activeEditorFile,
  onSelect,
  onEdit,
  onClose
}: {
  workspace: ServiceWorkspace
  configurations: RunConfiguration[]
  recentConfigurations: RunConfiguration[]
  groupedConfigurations: ToolbarGroup[]
  selectedConfigurationId: string | null
  isCurrentFileSelected: boolean
  activeEditorFile: ActiveEditorFile | null
  onSelect: (id: string) => void
  onEdit: (configId: string | null) => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [allExpanded, setAllExpanded] = useState(true)
  const runs = useServiceRuns()
  const composeStacks = useDockerComposeStore(
    (s) => s.stacksByWorkspace[workspace.key] ?? EMPTY_COMPOSE_STACKS
  )
  const managedRunningByRunKey = useDockerComposeStore((s) => s.managedRunningByRunKey)

  function renderConfigRow(config: RunConfiguration, sectionPrefix: string): React.JSX.Element {
    const kind = inferRunConfigurationKind(config)
    const runKey = serviceRunKey(workspace, config.id)
    const run = runs[runKey]
    const rowComposeRunning = isComposeConfigurationRunning({
      workspace,
      configuration: config,
      stacks: composeStacks,
      managedRunning: managedRunningByRunKey[runKey] ?? false
    })
    const rowRunActive = serviceRunIsActive(run) || rowComposeRunning
    const isSelected = !isCurrentFileSelected && selectedConfigurationId === config.id

    return (
      <div
        key={`${sectionPrefix}:${config.id}`}
        data-current={isSelected ? 'true' : undefined}
        className={cn(
          'group/config-row flex items-center gap-1.5 rounded-sm px-2 py-1 text-xs transition-colors',
          isSelected
            ? 'bg-accent text-accent-foreground'
            : 'text-popover-foreground hover:bg-accent'
        )}
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
          onClick={() => {
            onSelect(config.id)
            onClose()
          }}
        >
          <RunConfigurationIcon kind={kind} />
          <span
            className="truncate"
            title={config.projectFile?.unavailable ?? config.projectFile?.path}
          >
            {config.name}
          </span>
        </button>

        <div
          className={cn(
            'flex shrink-0 items-center gap-0.5 transition-opacity',
            rowRunActive
              ? 'opacity-100'
              : 'can-hover:opacity-0 can-hover:group-hover/config-row:opacity-100 focus-within:opacity-100'
          )}
        >
          <button
            type="button"
            className="flex size-5 items-center justify-center rounded-sm text-status-success hover:bg-foreground/10 disabled:opacity-40"
            disabled={Boolean(config.projectFile?.unavailable)}
            aria-label={
              rowRunActive
                ? t('ide.toolbar.rerunConfig', 'Rerun {{name}}', { name: config.name })
                : t('ide.toolbar.runConfig', 'Run {{name}}', { name: config.name })
            }
            onClick={(event) => {
              event.stopPropagation()
              onSelect(config.id)
              onClose()
              if (rowRunActive) {
                void rerunServiceConfiguration(workspace, config)
              } else {
                void runServiceConfiguration(workspace, config)
              }
            }}
          >
            {rowRunActive ? <RotateCw className="size-3" /> : <Play className="size-3" />}
          </button>

          {rowRunActive && (run?.tabId || rowComposeRunning) && (
            <button
              type="button"
              className="flex size-5 items-center justify-center rounded-sm text-destructive hover:bg-foreground/10"
              aria-label={t('ide.toolbar.stopConfig', 'Stop {{name}}', { name: config.name })}
              onClick={(event) => {
                event.stopPropagation()
                if (run?.tabId) {
                  stopServiceRun(run)
                } else {
                  void stopDockerComposeConfiguration(workspace, config)
                }
              }}
            >
              <Square className="size-3" />
            </button>
          )}

          <button
            type="button"
            className="flex size-5 items-center justify-center rounded-sm text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
            aria-label={t('ide.toolbar.editConfig', 'Edit {{name}}', { name: config.name })}
            onClick={(event) => {
              event.stopPropagation()
              onClose()
              onEdit(config.id)
            }}
          >
            <Pencil className="size-3" />
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="scrollbar-sleek max-h-80 overflow-y-auto p-1">
      {recentConfigurations.length > 0 && (
        <div className="pb-1">
          <div className="px-2 py-1 text-2xs font-medium text-muted-foreground">
            {t('ide.toolbar.recentConfigurations', 'Recent Configurations')}
          </div>
          {recentConfigurations.map((config) => renderConfigRow(config, 'recent'))}
          <div className="my-1 h-px bg-menu-separator" />
        </div>
      )}

      <div>
        <button
          type="button"
          onClick={() => setAllExpanded((value) => !value)}
          className="flex w-full items-center gap-1 rounded-sm px-2 py-1 text-left text-2xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          {allExpanded ? (
            <ChevronDown className="size-3 shrink-0" />
          ) : (
            <ChevronRight className="size-3 shrink-0" />
          )}
          <span>{t('ide.toolbar.allConfigurations', 'All Configurations')}</span>
          <span className="ml-0.5 tabular-nums opacity-75">{configurations.length}</span>
        </button>

        {allExpanded && (
          <div className="mt-0.5 space-y-1">
            {groupedConfigurations.length === 0 ? (
              <p className="px-2 py-1.5 text-xs text-muted-foreground">
                {t('ide.toolbar.noSavedConfigurations', 'No saved configurations yet.')}
              </p>
            ) : (
              groupedConfigurations.map((group, index) => (
                <div key={group.id}>
                  {index > 0 && <div className="my-1 h-px bg-menu-separator" />}
                  {group.items.map((config) => renderConfigRow(config, group.id))}
                </div>
              ))
            )}
          </div>
        )}
      </div>

      <div className="my-1 h-px bg-menu-separator" />

      <button
        type="button"
        data-current={isCurrentFileSelected ? 'true' : undefined}
        onClick={() => {
          onSelect(CURRENT_FILE_CONFIGURATION_ID)
          onClose()
        }}
        className={cn(
          'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs transition-colors',
          isCurrentFileSelected
            ? 'bg-accent text-accent-foreground'
            : 'text-popover-foreground hover:bg-accent'
        )}
      >
        <RunConfigurationIcon kind="current-file" />
        <span className="truncate">
          {activeEditorFile
            ? `${t('ide.toolbar.currentFile', 'Current File')} · ${activeEditorFile.name}`
            : t('ide.toolbar.currentFile', 'Current File')}
        </span>
      </button>

      <div className="my-1 h-px bg-menu-separator" />

      <button
        type="button"
        onClick={() => {
          onClose()
          onEdit(selectedConfigurationId)
        }}
        className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-popover-foreground hover:bg-accent"
      >
        <SlidersHorizontal className="size-3.5 shrink-0 text-muted-foreground" />
        <span>{t('ide.toolbar.editConfigurations', 'Edit Configurations…')}</span>
      </button>
    </div>
  )
}
