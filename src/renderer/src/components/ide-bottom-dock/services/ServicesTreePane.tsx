import {
  Box,
  Boxes,
  ChevronsDownUp,
  ChevronsUpDown,
  Container,
  Disc,
  Layers,
  Play,
  RefreshCw,
  Terminal
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { RunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import {
  serviceRunIsActive,
  serviceRunKey,
  useServiceRuns
} from '@/components/right-sidebar/services/run-service-configuration'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import type { DockerServicesSnapshot } from '../../../../../shared/docker-services/docker-services-contract'
import { ContainerTreeRow, ExpandChevron, TreeRow } from './ServicesTreeRows'
import type { DockerControl } from './docker-service-controls'
import { composeTreeState, dockerTreeStateTextClass } from './docker-service-status'
import {
  composeServiceContainers,
  composeServiceNames,
  isSameSelection,
  selectionToKey,
  type ServicesTreeSelection
} from './docker-services-tree'

type ServicesTreePaneProps = {
  workspace: ServiceWorkspace
  snapshot: DockerServicesSnapshot | null
  snapshotStale: boolean
  runConfigurations: RunConfiguration[]
  selection: ServicesTreeSelection
  expandedIds: Set<string>
  refreshing: boolean
  busy: boolean
  onSelect: (selection: ServicesTreeSelection) => void
  onDockerControl: (control: DockerControl, target: ServicesTreeSelection) => void
  onToggleExpand: (nodeId: string) => void
  onExpandAll: () => void
  onCollapseAll: () => void
  onRefresh: () => void
}

export function ServicesTreePane({
  workspace,
  snapshot,
  snapshotStale,
  runConfigurations,
  selection,
  expandedIds,
  refreshing,
  busy,
  onSelect,
  onDockerControl,
  onToggleExpand,
  onExpandAll,
  onCollapseAll,
  onRefresh
}: ServicesTreePaneProps): React.JSX.Element {
  const t = useTranslate()
  const runs = useServiceRuns()
  const dockerOpen = expandedIds.has('docker')
  const containersOpen = expandedIds.has('containers')
  const imagesOpen = expandedIds.has('images')
  const runOpen = expandedIds.has('run')

  const stacks = snapshot?.composeStacks ?? []
  const allContainers = snapshot?.allContainers ?? []
  const images = snapshot?.images ?? []
  const dockerMenu = { snapshot, busy, onSelect, onDockerControl }
  const snapshotState = snapshot?.available
    ? snapshotStale
      ? 'stale'
      : undefined
    : snapshot
      ? 'unavailable'
      : undefined
  const dockerLabel = t('ide.services.docker', 'Docker')

  return (
    <aside className="flex w-64 max-w-80 min-w-52 shrink-0 flex-col border-r border-border bg-card/30">
      <div className="flex h-8 shrink-0 items-center gap-0.5 border-b border-border px-1.5">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t('ide.services.refreshServices', 'Refresh Docker Services')}
              disabled={refreshing}
              onClick={onRefresh}
            >
              <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {t('ide.services.refresh', 'Refresh')}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t('ide.services.expandAll', 'Expand all')}
              onClick={onExpandAll}
            >
              <ChevronsUpDown className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {t('ide.services.expandAll', 'Expand all')}
          </TooltipContent>
        </Tooltip>

        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t('ide.services.collapseAll', 'Collapse all')}
              onClick={onCollapseAll}
            >
              <ChevronsDownUp className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {t('ide.services.collapseAll', 'Collapse all')}
          </TooltipContent>
        </Tooltip>
      </div>

      <div className="scrollbar-sleek flex-1 overflow-y-auto px-1 py-1">
        <TreeRow
          selected={isSameSelection(selection, { kind: 'docker-root' })}
          title={snapshotState ? dockerLabel : undefined}
          status={snapshotState}
          onClick={() => onSelect({ kind: 'docker-root' })}
        >
          <ExpandChevron
            expanded={dockerOpen}
            hasChildren
            onToggle={() => onToggleExpand('docker')}
          />
          <Box
            className={cn(
              'size-3.5 shrink-0',
              snapshotState ? dockerTreeStateTextClass(snapshotState) : 'text-muted-foreground'
            )}
            aria-hidden="true"
          />
          <span className="min-w-0 flex-1 truncate">{dockerLabel}</span>
        </TreeRow>

        {dockerOpen && (
          <div>
            {stacks.map((stack) => {
              const stackNodeId = `stack:${stack.project}`
              const stackOpen = expandedIds.has(stackNodeId)
              const stackTarget: ServicesTreeSelection = {
                kind: 'compose-stack',
                project: stack.project
              }
              const services = composeServiceNames(stack)
              const stackState = snapshotState ?? composeTreeState(stack.containers)
              const stackLabel = t('ide.services.dockerComposeStack', 'Docker-compose: {{name}}', {
                name: stack.name
              })
              return (
                <div key={stack.project}>
                  <TreeRow
                    indent={1}
                    selected={isSameSelection(selection, stackTarget)}
                    title={stackLabel}
                    status={stackState}
                    onClick={() => onSelect(stackTarget)}
                    docker={{ ...dockerMenu, target: stackTarget }}
                  >
                    <ExpandChevron
                      expanded={stackOpen}
                      hasChildren={services.length > 0 || stack.containers.length > 0}
                      onToggle={() => onToggleExpand(stackNodeId)}
                    />
                    <Layers
                      className={cn('size-3.5 shrink-0', dockerTreeStateTextClass(stackState))}
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1 truncate">{stack.name}</span>
                  </TreeRow>

                  {stackOpen &&
                    services.map((service) => {
                      const target: ServicesTreeSelection = {
                        kind: 'compose-service',
                        project: stack.project,
                        service
                      }
                      const nodeId = selectionToKey(target)
                      const open = expandedIds.has(nodeId)
                      const containers = composeServiceContainers(stack, service)
                      const serviceState = snapshotState ?? composeTreeState(containers)
                      const running = containers.filter(
                        (container) => container.state === 'running'
                      ).length
                      return (
                        <div key={nodeId}>
                          <TreeRow
                            indent={2}
                            selected={isSameSelection(selection, target)}
                            title={service}
                            status={serviceState}
                            onClick={() => onSelect(target)}
                            docker={{ ...dockerMenu, target }}
                          >
                            <ExpandChevron
                              expanded={open}
                              hasChildren={containers.length > 0}
                              onToggle={() => onToggleExpand(nodeId)}
                            />
                            <Boxes
                              className={cn(
                                'size-3.5 shrink-0',
                                dockerTreeStateTextClass(serviceState)
                              )}
                              aria-hidden="true"
                            />
                            <span className="min-w-0 flex-1 truncate">{service}</span>
                            {!snapshotState && containers.length > 0 && (
                              <span className="shrink-0 text-2xs text-muted-foreground">
                                {running}/{containers.length}
                              </span>
                            )}
                          </TreeRow>
                          {open &&
                            containers.map((container) => (
                              <ContainerTreeRow
                                key={container.id}
                                indent={3}
                                container={container}
                                selection={selection}
                                snapshotState={snapshotState}
                                menu={dockerMenu}
                              />
                            ))}
                        </div>
                      )
                    })}
                  {stackOpen &&
                    stack.containers
                      .filter((container) => !container.composeService)
                      .map((container) => (
                        <ContainerTreeRow
                          key={container.id}
                          indent={2}
                          container={container}
                          selection={selection}
                          snapshotState={snapshotState}
                          menu={dockerMenu}
                        />
                      ))}
                </div>
              )
            })}

            <TreeRow
              indent={1}
              selected={isSameSelection(selection, { kind: 'containers-folder' })}
              onClick={() => onSelect({ kind: 'containers-folder' })}
            >
              <ExpandChevron
                expanded={containersOpen}
                hasChildren={allContainers.length > 0}
                onToggle={() => onToggleExpand('containers')}
              />
              <Container className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">
                {t('ide.services.containers', 'Containers')}
              </span>
              {allContainers.length > 0 && (
                <span className="text-2xs text-muted-foreground">{allContainers.length}</span>
              )}
            </TreeRow>

            {containersOpen &&
              allContainers.map((container) => (
                <ContainerTreeRow
                  key={`all-${container.id}`}
                  indent={2}
                  container={container}
                  selection={selection}
                  snapshotState={snapshotState}
                  menu={dockerMenu}
                />
              ))}

            <TreeRow
              indent={1}
              selected={isSameSelection(selection, { kind: 'images-folder' })}
              onClick={() => onSelect({ kind: 'images-folder' })}
            >
              <ExpandChevron
                expanded={imagesOpen}
                hasChildren={images.length > 0}
                onToggle={() => onToggleExpand('images')}
              />
              <Disc className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{t('ide.services.images', 'Images')}</span>
              {images.length > 0 && (
                <span className="text-2xs text-muted-foreground">{images.length}</span>
              )}
            </TreeRow>

            {imagesOpen &&
              images.map((image) => {
                const label = `${image.repository}:${image.tag}`
                return (
                  <TreeRow
                    key={`${image.id}-${label}`}
                    indent={2}
                    selected={isSameSelection(selection, { kind: 'image', imageId: image.id })}
                    title={label}
                    onClick={() => onSelect({ kind: 'image', imageId: image.id })}
                  >
                    <Disc className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                  </TreeRow>
                )
              })}
          </div>
        )}

        {runConfigurations.length > 0 && (
          <div className="mt-1 border-t border-border/60 pt-1">
            <TreeRow
              selected={isSameSelection(selection, { kind: 'run-root' })}
              onClick={() => onSelect({ kind: 'run-root' })}
            >
              <ExpandChevron
                expanded={runOpen}
                hasChildren
                onToggle={() => onToggleExpand('run')}
              />
              <Play className="size-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{t('ide.services.runGroup', 'Run')}</span>
              <span className="text-2xs text-muted-foreground">{runConfigurations.length}</span>
            </TreeRow>

            {runOpen &&
              runConfigurations.map((config) => {
                const run = runs[serviceRunKey(workspace, config.id)]
                const active = serviceRunIsActive(run)
                const dotClass = active
                  ? 'bg-status-success'
                  : run?.status === 'failed'
                    ? 'bg-destructive'
                    : 'bg-muted-foreground/45'
                return (
                  <TreeRow
                    key={config.id}
                    indent={1}
                    selected={isSameSelection(selection, {
                      kind: 'run-config',
                      configId: config.id
                    })}
                    title={config.name}
                    onClick={() => onSelect({ kind: 'run-config', configId: config.id })}
                  >
                    <span className={cn('size-1.5 shrink-0 rounded-full', dotClass)} />
                    <Terminal className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{config.name}</span>
                  </TreeRow>
                )
              })}
          </div>
        )}
      </div>
    </aside>
  )
}
