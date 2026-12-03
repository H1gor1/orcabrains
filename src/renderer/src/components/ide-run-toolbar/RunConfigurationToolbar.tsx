import { useEffect, useMemo, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { useTranslate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useIdeBottomDockStore } from '@/components/ide-bottom-dock/ide-bottom-dock-state'
import {
  inferRunConfigurationKind,
  isDebuggableRunConfiguration,
  type RunConfiguration,
  type RunConfigurationKind
} from '@/components/right-sidebar/services/run-configuration-storage'
import {
  runServiceConfiguration,
  serviceRunIsActive,
  serviceRunKey,
  stopServiceRun,
  useServiceRuns
} from '@/components/right-sidebar/services/run-service-configuration'
import {
  resolveServiceWorkspace,
  type ServiceWorkspace
} from '@/components/right-sidebar/services/service-workspace'
import {
  EMPTY_COMPOSE_STACKS,
  isComposeConfigurationRunning,
  refreshWorkspaceComposeStacks,
  useDockerComposeStore
} from './docker-compose-state'
import {
  rerunServiceConfiguration,
  runCurrentFile,
  stopDockerComposeConfiguration
} from './run-configuration-execution'
import {
  buildActiveEditorFile,
  getCurrentFileExecutionSpec,
  isLocalDesktopWorkspace,
  selectActiveEditorFilePath
} from './run-configuration-launch-command'
import {
  CURRENT_FILE_CONFIGURATION_ID,
  EMPTY_RECENT_IDS,
  EMPTY_RUN_CONFIGURATIONS,
  useRunConfigurationsStore
} from './run-configuration-store'
import { RunConfigurationActionButtons } from './RunConfigurationActionButtons'
import { RunConfigurationIcon } from './RunConfigurationIcon'
import { RunConfigurationMenuContent } from './RunConfigurationMenuContent'

type ToolbarGroupId = 'docker-compose' | 'jvm' | 'node' | 'shell'

const TOOLBAR_GROUP_ORDER: readonly ToolbarGroupId[] = ['docker-compose', 'jvm', 'node', 'shell']

const NO_DRAG_STYLE: React.CSSProperties & { WebkitAppRegion: 'no-drag' } = {
  WebkitAppRegion: 'no-drag'
}

function toToolbarGroupId(kind: RunConfigurationKind): ToolbarGroupId {
  return kind === 'java' || kind === 'spring-boot' ? 'jvm' : kind
}

export function RunConfigurationToolbar(): React.JSX.Element | null {
  const worktree = useActiveWorktree()
  const workspace = useAppStore(
    useShallow((state) =>
      worktree?.path ? resolveServiceWorkspace(state, worktree.id, worktree.path) : null
    )
  )

  if (!workspace) {
    return null
  }

  return <WorkspaceRunConfigurationToolbar key={workspace.key} workspace={workspace} />
}

function WorkspaceRunConfigurationToolbar({
  workspace
}: {
  workspace: ServiceWorkspace
}): React.JSX.Element {
  const t = useTranslate()
  const [pickerOpen, setPickerOpen] = useState(false)

  const refreshProjectConfigurations = useRunConfigurationsStore(
    (s) => s.refreshProjectConfigurations
  )
  const selectConfiguration = useRunConfigurationsStore((s) => s.selectConfiguration)
  const openEditDialog = useRunConfigurationsStore((s) => s.openEditDialog)

  useEffect(() => {
    void refreshProjectConfigurations(workspace)
  }, [refreshProjectConfigurations, workspace])

  const configurations = useRunConfigurationsStore(
    (s) => s.configurationsByWorkspace[workspace.key] ?? EMPTY_RUN_CONFIGURATIONS
  )
  const selectedId = useRunConfigurationsStore(
    (s) => s.selectedIdByWorkspace[workspace.key] ?? null
  )
  const recentIds = useRunConfigurationsStore(
    (s) => s.recentIdsByWorkspace[workspace.key] ?? EMPTY_RECENT_IDS
  )

  const runs = useServiceRuns()
  const activeDebug = useIdeBottomDockStore(
    (s) => s.activeDebugByWorktree[workspace.worktreeId] ?? null
  )
  const openDockTab = useIdeBottomDockStore((s) => s.openTab)
  const requestDebugConfiguration = useIdeBottomDockStore((s) => s.requestDebugConfiguration)

  const activeFileRelativePath = useAppStore((state) =>
    selectActiveEditorFilePath(state, workspace.worktreeId)
  )
  const activeEditorFile = useMemo(
    () => buildActiveEditorFile(activeFileRelativePath),
    [activeFileRelativePath]
  )

  const composeStacks = useDockerComposeStore(
    (s) => s.stacksByWorkspace[workspace.key] ?? EMPTY_COMPOSE_STACKS
  )
  const managedRunningByRunKey = useDockerComposeStore((s) => s.managedRunningByRunKey)
  const hasComposeConfig = useMemo(
    () => configurations.some((entry) => inferRunConfigurationKind(entry) === 'docker-compose'),
    [configurations]
  )
  const anyComposeRunning = useMemo(
    () =>
      hasComposeConfig &&
      configurations.some((entry) =>
        isComposeConfigurationRunning({
          workspace,
          configuration: entry,
          stacks: composeStacks,
          managedRunning: managedRunningByRunKey[serviceRunKey(workspace, entry.id)] ?? false
        })
      ),
    [composeStacks, configurations, hasComposeConfig, managedRunningByRunKey, workspace]
  )

  useEffect(() => {
    if (!isLocalDesktopWorkspace(workspace) || !hasComposeConfig) {
      return
    }
    void refreshWorkspaceComposeStacks(workspace)
    const onFocus = (): void => {
      void refreshWorkspaceComposeStacks(workspace)
    }
    window.addEventListener('focus', onFocus)
    if (!anyComposeRunning) {
      return () => window.removeEventListener('focus', onFocus)
    }
    const stopPolling = installWindowVisibilityInterval({
      run: () => void refreshWorkspaceComposeStacks(workspace),
      intervalMs: 3000,
      slowWhileUnfocused: true
    })
    return () => {
      window.removeEventListener('focus', onFocus)
      stopPolling()
    }
  }, [anyComposeRunning, hasComposeConfig, workspace])

  const currentFileSpec = activeEditorFile
    ? getCurrentFileExecutionSpec(activeEditorFile.relativePath)
    : null

  const isCurrentFileSelected = selectedId === CURRENT_FILE_CONFIGURATION_ID
  const selectedConfiguration = useMemo(
    () =>
      isCurrentFileSelected
        ? null
        : (configurations.find((entry) => entry.id === selectedId) ?? configurations[0] ?? null),
    [configurations, isCurrentFileSelected, selectedId]
  )

  const recentConfigurations = useMemo(() => {
    const byId = new Map(configurations.map((entry) => [entry.id, entry]))
    return recentIds
      .map((id) => byId.get(id))
      .filter((entry): entry is RunConfiguration => Boolean(entry))
  }, [configurations, recentIds])

  const groupedConfigurations = useMemo(() => {
    const buckets: Record<ToolbarGroupId, RunConfiguration[]> = {
      'docker-compose': [],
      jvm: [],
      node: [],
      shell: []
    }
    for (const config of configurations) {
      buckets[toToolbarGroupId(inferRunConfigurationKind(config))].push(config)
    }
    return TOOLBAR_GROUP_ORDER.map((id) => ({ id, items: buckets[id] })).filter(
      (group) => group.items.length > 0
    )
  }, [configurations])

  const activeRunId = isCurrentFileSelected
    ? CURRENT_FILE_CONFIGURATION_ID
    : (selectedConfiguration?.id ?? null)
  const selectedRun = activeRunId ? runs[serviceRunKey(workspace, activeRunId)] : undefined
  const isSelectedComposeRunning = Boolean(
    selectedConfiguration &&
    isComposeConfigurationRunning({
      workspace,
      configuration: selectedConfiguration,
      stacks: composeStacks,
      managedRunning:
        managedRunningByRunKey[serviceRunKey(workspace, selectedConfiguration.id)] ?? false
    })
  )
  const isRunActive = serviceRunIsActive(selectedRun) || isSelectedComposeRunning
  const isSelectedDebugActive =
    Boolean(activeDebug) &&
    (selectedConfiguration
      ? activeDebug?.configurationId === selectedConfiguration.id ||
        activeDebug?.configurationId === null
      : isCurrentFileSelected && activeDebug?.configurationId === CURRENT_FILE_CONFIGURATION_ID)
  const isStoppable = isRunActive || Boolean(activeDebug)

  const selectedKind = isCurrentFileSelected
    ? 'current-file'
    : selectedConfiguration
      ? inferRunConfigurationKind(selectedConfiguration)
      : 'shell'

  const displayName = isCurrentFileSelected
    ? activeEditorFile
      ? activeEditorFile.name
      : t('ide.toolbar.currentFile', 'Current File')
    : (selectedConfiguration?.name ?? t('ide.toolbar.addConfiguration', 'Add Configuration'))

  const debugRuntime: 'java' | 'node' | null = isCurrentFileSelected
    ? (currentFileSpec?.runtime ?? null)
    : selectedConfiguration && isDebuggableRunConfiguration(selectedConfiguration)
      ? inferRunConfigurationKind(selectedConfiguration) === 'node'
        ? 'node'
        : 'java'
      : null

  const canRun =
    Boolean(selectedConfiguration && !selectedConfiguration.projectFile?.unavailable) ||
    Boolean(isCurrentFileSelected && currentFileSpec)
  const canDebug = Boolean(debugRuntime)

  function handleRun(): void {
    if (isCurrentFileSelected) {
      if (activeEditorFile && currentFileSpec) {
        void runCurrentFile(workspace, activeEditorFile)
      }
      return
    }
    if (!selectedConfiguration) {
      openEditDialog(workspace.key)
      return
    }
    if (isRunActive) {
      void rerunServiceConfiguration(workspace, selectedConfiguration)
    } else {
      void runServiceConfiguration(workspace, selectedConfiguration)
    }
  }

  function handlePickerOpenChange(open: boolean): void {
    setPickerOpen(open)
    if (open) {
      void refreshProjectConfigurations(workspace)
    }
  }

  function handleDebug(): void {
    if (!debugRuntime) {
      return
    }
    if (isCurrentFileSelected) {
      requestDebugConfiguration(CURRENT_FILE_CONFIGURATION_ID, debugRuntime, true)
      return
    }
    if (selectedConfiguration) {
      requestDebugConfiguration(selectedConfiguration.id, debugRuntime, true)
    }
  }

  function handleStop(): void {
    if (serviceRunIsActive(selectedRun) && selectedRun?.tabId) {
      stopServiceRun(selectedRun)
    } else if (isSelectedComposeRunning && selectedConfiguration) {
      void stopDockerComposeConfiguration(workspace, selectedConfiguration)
    }
    if (activeDebug) {
      const api = activeDebug.runtime === 'java' ? window.api.javaDebug : window.api.nodeDebug
      void api?.command(workspace.worktreeId, 'stop')
    }
  }

  return (
    <div
      className="my-auto flex shrink-0 items-center gap-0.5 pl-1"
      style={NO_DRAG_STYLE}
      data-run-configuration-toolbar=""
    >
      <Popover open={pickerOpen} onOpenChange={handlePickerOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={t('ide.toolbar.selectConfiguration', 'Select run configuration')}
            className="inline-flex h-7 max-w-44 items-center gap-1.5 rounded-md border border-border/70 bg-background/60 px-2 text-xs font-medium text-foreground transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none dark:bg-input/25 dark:hover:bg-accent"
          >
            <RunConfigurationIcon kind={selectedKind} />
            <span className="truncate">{displayName}</span>
            <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" sideOffset={6} tone="menu" className="w-72" wheelScroll>
          <RunConfigurationMenuContent
            workspace={workspace}
            configurations={configurations}
            recentConfigurations={recentConfigurations}
            groupedConfigurations={groupedConfigurations}
            selectedConfigurationId={selectedConfiguration?.id ?? null}
            isCurrentFileSelected={isCurrentFileSelected}
            activeEditorFile={activeEditorFile}
            onSelect={(id) => selectConfiguration(workspace.key, id)}
            onEdit={(configId) => openEditDialog(workspace.key, { configId })}
            onClose={() => setPickerOpen(false)}
          />
        </PopoverContent>
      </Popover>

      <RunConfigurationActionButtons
        displayName={displayName}
        hasConfigurations={configurations.length > 0}
        isCurrentFileSelected={isCurrentFileSelected}
        canRun={canRun}
        isRunActive={isRunActive}
        canDebug={canDebug}
        isSelectedDebugActive={isSelectedDebugActive}
        isStoppable={isStoppable}
        onRun={handleRun}
        onDebug={handleDebug}
        onStop={handleStop}
        onEditConfigurations={() =>
          openEditDialog(workspace.key, {
            configId: selectedConfiguration?.id ?? null
          })
        }
        onOpenDockTab={openDockTab}
      />
    </div>
  )
}
