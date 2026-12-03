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
  containerStateDotClass,
  isSameSelection,
  type ServicesTreeSelection
} from './docker-services-tree'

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
  docker
}: {
  selected: boolean
  indent?: number
  onClick: () => void
  children: React.ReactNode
  title?: string
  docker?: DockerTreeMenu & { target: ServicesTreeSelection }
}): React.JSX.Element {
  const row = (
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
  menu
}: {
  container: DockerContainerInfo
  indent: number
  selection: ServicesTreeSelection
  menu: DockerTreeMenu
}): React.JSX.Element {
  const target: ServicesTreeSelection = { kind: 'container', containerId: container.id }
  return (
    <TreeRow
      indent={indent}
      selected={isSameSelection(selection, target)}
      title={container.name}
      onClick={() => menu.onSelect(target)}
      docker={{ ...menu, target }}
    >
      <span
        className={cn('size-1.5 shrink-0 rounded-full', containerStateDotClass(container.state))}
        aria-hidden="true"
      />
      <Container className="size-3.5 shrink-0 text-muted-foreground" />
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
