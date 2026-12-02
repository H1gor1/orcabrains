import {
  ArrowDownToLine,
  Box,
  Container,
  Disc,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  RotateCw,
  Square,
  Terminal,
  Trash2
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { RunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import {
  runServiceConfiguration,
  serviceRunIsActive,
  serviceRunKey,
  stopServiceRun,
  useServiceRuns
} from '@/components/right-sidebar/services/run-service-configuration'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import type {
  DockerComposeAction,
  DockerComposeStack,
  DockerContainerAction,
  DockerContainerInfo,
  DockerServicesSnapshot
} from '../../../../../shared/docker-services/docker-services-contract'
import {
  containerStateLabel,
  findSelectedComposeStack,
  findSelectedContainer,
  selectionToKey,
  type ServicesTreeSelection
} from './docker-services-tree'

export function ServicesContextHeader({
  workspace,
  snapshot,
  selection,
  runConfigurations,
  busyKey,
  refreshing,
  onRefresh,
  onComposeAction,
  onContainerAction
}: {
  workspace: ServiceWorkspace
  snapshot: DockerServicesSnapshot | null
  selection: ServicesTreeSelection
  runConfigurations: RunConfiguration[]
  busyKey: string | null
  refreshing: boolean
  onRefresh: () => void
  onComposeAction: (stack: DockerComposeStack, action: DockerComposeAction) => void
  onContainerAction: (container: DockerContainerInfo, action: DockerContainerAction) => void
}): React.JSX.Element {
  const t = useTranslate()
  const runs = useServiceRuns()
  const selectedStack = findSelectedComposeStack(snapshot, selection)
  const selectedContainer = findSelectedContainer(snapshot, selection)
  const selectedRunConfig =
    selection.kind === 'run-config'
      ? (runConfigurations.find((cfg) => cfg.id === selection.configId) ?? null)
      : null
  const selectedRun = selectedRunConfig
    ? runs[serviceRunKey(workspace, selectedRunConfig.id)]
    : undefined
  const isBusy = busyKey === selectionToKey(selection)

  return (
    <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card/20 px-3 py-1.5">
      {selectedStack ? (
        <>
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <Layers className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate font-medium">
              {t('ide.services.dockerComposeStack', 'Docker-compose: {{name}}', {
                name: selectedStack.name
              })}
            </span>
            <span className="text-border">|</span>
            <span className="shrink-0 text-muted-foreground">
              {t('ide.services.composeRunningCount', 'Running: ({{running}}/{{total}})', {
                running: selectedStack.runningCount,
                total: selectedStack.totalCount
              })}
            </span>
            {isBusy && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
          </div>
          <div className="flex items-center gap-1.5">
            {selectedStack.runningCount === 0 ? (
              <Button
                variant="outline"
                size="xs"
                disabled={isBusy || selectedStack.configFiles.length === 0 || !snapshot?.available}
                onClick={() => onComposeAction(selectedStack, 'up')}
              >
                <Play />
                {t('ide.services.start', 'Start')}
              </Button>
            ) : (
              <>
                <Button
                  variant="outline"
                  size="xs"
                  disabled={
                    isBusy || selectedStack.configFiles.length === 0 || !snapshot?.available
                  }
                  onClick={() => onComposeAction(selectedStack, 'restart')}
                >
                  <RotateCw />
                  {t('ide.services.restart', 'Restart')}
                </Button>
                <Button
                  variant="outline"
                  size="xs"
                  disabled={
                    isBusy || selectedStack.configFiles.length === 0 || !snapshot?.available
                  }
                  onClick={() => onComposeAction(selectedStack, 'stop')}
                >
                  <Square />
                  {t('ide.services.stopAction', 'Stop')}
                </Button>
              </>
            )}
            <Button
              variant="outline"
              size="xs"
              disabled={isBusy || selectedStack.configFiles.length === 0 || !snapshot?.available}
              onClick={() => onComposeAction(selectedStack, 'down')}
            >
              <ArrowDownToLine />
              {t('ide.services.down', 'Down')}
            </Button>
          </div>
        </>
      ) : selectedContainer ? (
        <>
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <Container className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate font-medium">{selectedContainer.name}</span>
            <span className="text-border">|</span>
            <span className="truncate text-muted-foreground">
              {containerStateLabel(selectedContainer.state, t)}
              {selectedContainer.status ? ` — ${selectedContainer.status}` : ''}
            </span>
            {isBusy && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
          </div>
          <div className="flex items-center gap-1.5">
            {selectedContainer.state === 'running' ? (
              <>
                <Button
                  variant="outline"
                  size="xs"
                  disabled={isBusy}
                  onClick={() => onContainerAction(selectedContainer, 'restart')}
                >
                  <RotateCw />
                  {t('ide.services.restart', 'Restart')}
                </Button>
                <Button
                  variant="outline"
                  size="xs"
                  disabled={isBusy}
                  onClick={() => onContainerAction(selectedContainer, 'stop')}
                >
                  <Square />
                  {t('ide.services.stopAction', 'Stop')}
                </Button>
              </>
            ) : (
              <Button
                variant="outline"
                size="xs"
                disabled={isBusy}
                onClick={() => onContainerAction(selectedContainer, 'start')}
              >
                <Play />
                {t('ide.services.start', 'Start')}
              </Button>
            )}
            <Button
              variant="ghost-destructive"
              size="xs"
              disabled={isBusy}
              onClick={() => onContainerAction(selectedContainer, 'remove')}
            >
              <Trash2 />
              {t('ide.services.remove', 'Remove')}
            </Button>
          </div>
        </>
      ) : selectedRunConfig ? (
        <>
          <div className="flex min-w-0 items-center gap-2 text-xs">
            <Terminal className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate font-medium">{selectedRunConfig.name}</span>
            <span className="text-border">|</span>
            <span className="truncate text-muted-foreground">
              {selectedRun?.status ?? t('ide.services.idle', 'idle')}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {selectedRun?.tabId && (
              <Button
                variant="outline"
                size="xs"
                onClick={() => {
                  const state = useAppStore.getState()
                  if (selectedRun.tabId) {
                    state.setActiveTab(selectedRun.tabId)
                    state.setActiveTabType('terminal', workspace.worktreeId)
                  }
                }}
              >
                <Terminal />
                {t('ide.services.focusTerminal', 'Focus Terminal')}
              </Button>
            )}
            {selectedRunConfig.command && (
              <Button
                variant="outline"
                size="xs"
                onClick={() => {
                  if (serviceRunIsActive(selectedRun) && selectedRun) {
                    stopServiceRun(selectedRun)
                  } else {
                    void runServiceConfiguration(workspace, selectedRunConfig)
                  }
                }}
              >
                {serviceRunIsActive(selectedRun) ? <Square /> : <Play />}
                {serviceRunIsActive(selectedRun)
                  ? t('ide.services.stopAction', 'Stop')
                  : t('ide.services.run', 'Run')}
              </Button>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="flex min-w-0 items-center gap-2 text-xs">
            {selection.kind === 'images-folder' || selection.kind === 'image' ? (
              <Disc className="size-3.5 shrink-0 text-muted-foreground" />
            ) : selection.kind === 'containers-folder' ? (
              <Container className="size-3.5 shrink-0 text-muted-foreground" />
            ) : (
              <Box className="size-3.5 shrink-0 text-muted-foreground" />
            )}
            <span className="font-medium">
              {selection.kind === 'containers-folder'
                ? t('ide.services.containersCount', 'Containers ({{count}})', {
                    count: snapshot?.allContainers.length ?? 0
                  })
                : selection.kind === 'images-folder'
                  ? t('ide.services.imagesCount', 'Images ({{count}})', {
                      count: snapshot?.images.length ?? 0
                    })
                  : selection.kind === 'run-root'
                    ? t('ide.services.runCount', 'Run ({{count}})', {
                        count: runConfigurations.length
                      })
                    : t(
                        'ide.services.dockerSummary',
                        'Docker ({{stacks}} stacks, {{containers}} containers)',
                        {
                          stacks: snapshot?.composeStacks.length ?? 0,
                          containers: snapshot?.allContainers.length ?? 0
                        }
                      )}
            </span>
          </div>
          <Button variant="outline" size="xs" disabled={refreshing} onClick={onRefresh}>
            <RefreshCw className={cn(refreshing && 'animate-spin')} />
            {t('ide.services.refresh', 'Refresh')}
          </Button>
        </>
      )}
    </div>
  )
}
