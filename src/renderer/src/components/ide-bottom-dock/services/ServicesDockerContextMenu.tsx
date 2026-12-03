import { Fragment, useState } from 'react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@/components/ui/context-menu'
import { useTranslate } from '@/i18n/use-translate'
import type { DockerServicesSnapshot } from '../../../../../shared/docker-services/docker-services-contract'
import { dockerControls, type DockerControl } from './docker-service-controls'
import type { ServicesTreeSelection } from './docker-services-tree'

export function ServicesDockerContextMenu({
  snapshot,
  target,
  busy,
  onSelect,
  onControl,
  children
}: {
  snapshot: DockerServicesSnapshot | null
  target: ServicesTreeSelection
  busy: boolean
  onSelect: (target: ServicesTreeSelection) => void
  onControl: (control: DockerControl, target: ServicesTreeSelection) => void
  children: React.ReactElement
}): React.JSX.Element {
  const t = useTranslate()
  const [opened, setOpened] = useState(false)
  const rows = opened ? dockerControls(snapshot, target, t) : []
  if (!snapshot?.available) {
    return children
  }
  return (
    <ContextMenu
      onOpenChange={(open) => {
        setOpened(open)
        if (open) {
          onSelect(target)
        }
      }}
    >
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      {opened && rows.length > 0 && (
        <ContextMenuContent>
          {rows.map(({ control, label, icon: Icon, destructive }, index) => (
            <Fragment key={control.kind === 'action' ? control.request.action : control.kind}>
              {(control.kind === 'logs' || control.kind === 'source') &&
                (rows[index - 1]?.control.kind === 'action' ||
                  rows[index - 1]?.control.kind === 'scale') && <ContextMenuSeparator />}
              <ContextMenuItem
                disabled={busy && (control.kind === 'action' || control.kind === 'scale')}
                variant={destructive ? 'destructive' : 'default'}
                onSelect={() => onControl(control, target)}
              >
                <Icon />
                {label}
              </ContextMenuItem>
            </Fragment>
          ))}
        </ContextMenuContent>
      )}
    </ContextMenu>
  )
}
