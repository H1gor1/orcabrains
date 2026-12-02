import {
  Box,
  ChevronDown,
  ChevronRight,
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
import {
  containerStateDotClass,
  isSameSelection,
  type ServicesTreeSelection
} from './docker-services-tree'

type ServicesTreePaneProps = {
  workspace: ServiceWorkspace
  snapshot: DockerServicesSnapshot | null
  runConfigurations: RunConfiguration[]
  selection: ServicesTreeSelection
  expandedIds: Set<string>
  refreshing: boolean
  onSelect: (selection: ServicesTreeSelection) => void
  onToggleExpand: (nodeId: string) => void
  onExpandAll: () => void
  onCollapseAll: () => void
  onRefresh: () => void
}

function TreeRow({
  selected,
  indent = 0,
  onClick,
  children,
  title
}: {
  selected: boolean
  indent?: number
  onClick: () => void
  children: React.ReactNode
  title?: string
}): React.JSX.Element {
  return (
    <button
      type="button"
      title={title}
      data-current={selected ? 'true' : undefined}
      onClick={onClick}
      style={{ paddingLeft: `${8 + indent * 14}px` }}
      className={cn(
        'flex h-7 w-full items-center gap-1.5 rounded-sm pr-2 text-left text-[13px] transition-colors',
        'hover:bg-accent hover:text-accent-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
        selected && 'bg-accent font-medium text-accent-foreground'
      )}
    >
      {children}
    </button>
  )
}

function ExpandChevron({
  expanded,
  hasChildren,
  onToggle
}: {
  expanded: boolean
  hasChildren: boolean
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  if (!hasChildren) {
    return <span className="inline-block size-3.5 shrink-0" aria-hidden="true" />
  }
  return (
    <span
      role="button"
      tabIndex={-1}
      aria-label={
        expanded ? t('ide.services.collapse', 'Collapse') : t('ide.services.expand', 'Expand')
      }
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
      className="inline-flex size-3.5 shrink-0 items-center justify-center rounded-xs text-muted-foreground hover:text-foreground"
    >
      {expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
    </span>
  )
}

export function ServicesTreePane({
  workspace,
  snapshot,
  runConfigurations,
  selection,
  expandedIds,
  refreshing,
  onSelect,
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
          onClick={() => onSelect({ kind: 'docker-root' })}
        >
          <ExpandChevron
            expanded={dockerOpen}
            hasChildren
            onToggle={() => onToggleExpand('docker')}
          />
          <span className="relative inline-flex shrink-0 items-center">
            <Box className="size-3.5 text-muted-foreground" />
            {snapshot && !snapshot.available && (
              <span
                className="absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full bg-status-warning"
                aria-hidden="true"
              />
            )}
          </span>
          <span className="min-w-0 flex-1 truncate">{t('ide.services.docker', 'Docker')}</span>
        </TreeRow>

        {dockerOpen && (
          <div>
            {stacks.map((stack) => {
              const stackNodeId = `stack:${stack.project}`
              const stackOpen = expandedIds.has(stackNodeId)
              const stackSelected = isSameSelection(selection, {
                kind: 'compose-stack',
                project: stack.project
              })
              const stackLabel = t('ide.services.dockerComposeStack', 'Docker-compose: {{name}}', {
                name: stack.name
              })
              return (
                <div key={stack.project}>
                  <TreeRow
                    indent={1}
                    selected={stackSelected}
                    title={stackLabel}
                    onClick={() => onSelect({ kind: 'compose-stack', project: stack.project })}
                  >
                    <ExpandChevron
                      expanded={stackOpen}
                      hasChildren={stack.containers.length > 0}
                      onToggle={() => onToggleExpand(stackNodeId)}
                    />
                    <span className="relative inline-flex shrink-0 items-center">
                      <Layers className="size-3.5 text-muted-foreground" />
                      {stack.runningCount > 0 && (
                        <span
                          className="bg-status-success absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full"
                          aria-hidden="true"
                        />
                      )}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{stackLabel}</span>
                  </TreeRow>

                  {stackOpen &&
                    stack.containers.map((container) => (
                      <TreeRow
                        key={container.id}
                        indent={2}
                        selected={isSameSelection(selection, {
                          kind: 'container',
                          containerId: container.id
                        })}
                        title={container.name}
                        onClick={() => onSelect({ kind: 'container', containerId: container.id })}
                      >
                        <span
                          className={cn(
                            'size-1.5 shrink-0 rounded-full',
                            containerStateDotClass(container.state)
                          )}
                          aria-hidden="true"
                        />
                        <Container className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 truncate">
                          {container.composeService || container.name}
                        </span>
                      </TreeRow>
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
                <TreeRow
                  key={`all-${container.id}`}
                  indent={2}
                  selected={isSameSelection(selection, {
                    kind: 'container',
                    containerId: container.id
                  })}
                  title={container.name}
                  onClick={() => onSelect({ kind: 'container', containerId: container.id })}
                >
                  <span
                    className={cn(
                      'size-1.5 shrink-0 rounded-full',
                      containerStateDotClass(container.state)
                    )}
                    aria-hidden="true"
                  />
                  <Container className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{container.name}</span>
                </TreeRow>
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
