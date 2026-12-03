import { ChevronDown, ChevronRight, Container } from 'lucide-react'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type {
  DockerContainerInfo,
  DockerServicesSnapshot
} from '../../../../../shared/docker-services/docker-services-contract'
import { ServicesDockerContextMenu } from './ServicesDockerContextMenu'
import type { DockerControl } from './docker-service-controls'
import {
  dockerStateLabel,
  dockerTreeStateTextClass,
  type DockerTreeState
} from './docker-service-status'
import { isSameSelection, type ServicesTreeSelection } from './docker-services-tree'

export type DockerTreeMenu = {
  snapshot: DockerServicesSnapshot | null
  busy: boolean
  onSelect: (selection: ServicesTreeSelection) => void
  onDockerControl: (control: DockerControl, target: ServicesTreeSelection) => void
}

export function TreeRow({
  selected,
  indent = 0,
  onClick,
  children,
  title,
  status,
  docker
}: {
  selected: boolean
  indent?: number
  onClick: () => void
  children: React.ReactNode
  title?: string
  status?: DockerTreeState
  docker?: DockerTreeMenu & { target: ServicesTreeSelection }
}): React.JSX.Element {
  const t = useTranslate()
  const statusLabel = status && dockerStateLabel(status, t)
  const row = (
    <button
      type="button"
      title={title && statusLabel ? `${title} · ${statusLabel}` : title}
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
      {status && (
        <span className={cn('max-w-[50%] truncate text-2xs', dockerTreeStateTextClass(status))}>
          {statusLabel}
        </span>
      )}
    </button>
  )
  return docker ? (
    <ServicesDockerContextMenu
      snapshot={docker.snapshot}
      target={docker.target}
      busy={docker.busy}
      onSelect={docker.onSelect}
      onControl={docker.onDockerControl}
    >
      {row}
    </ServicesDockerContextMenu>
  ) : (
    row
  )
}

export function ContainerTreeRow({
  container,
  indent,
  selection,
  snapshotState,
  menu
}: {
  container: DockerContainerInfo
  indent: number
  selection: ServicesTreeSelection
  snapshotState: 'stale' | 'unavailable' | undefined
  menu: DockerTreeMenu
}): React.JSX.Element {
  const target: ServicesTreeSelection = { kind: 'container', containerId: container.id }
  const status = snapshotState ?? container.state
  return (
    <TreeRow
      indent={indent}
      selected={isSameSelection(selection, target)}
      title={container.name}
      status={status}
      onClick={() => menu.onSelect(target)}
      docker={{ ...menu, target }}
    >
      <span className="inline-block size-3.5 shrink-0" aria-hidden="true" />
      <Container
        className={cn('size-3.5 shrink-0', dockerTreeStateTextClass(status))}
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1 truncate">{container.name}</span>
    </TreeRow>
  )
}

export function ExpandChevron({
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
