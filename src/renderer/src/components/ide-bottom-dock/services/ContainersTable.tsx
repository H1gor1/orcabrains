import { Container, Play, RotateCw, Square, Trash2 } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type {
  DockerContainerAction,
  DockerContainerInfo
} from '../../../../../shared/docker-services/docker-services-contract'
import { containerStateDotClass, containerStateLabel } from './docker-services-tree'

export function ContainerStateBadge({
  container
}: {
  container: DockerContainerInfo
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Badge variant="outline">
      <span
        className={cn('size-1.5 rounded-full', containerStateDotClass(container.state))}
        aria-hidden="true"
      />
      {containerStateLabel(container.state, t)}
    </Badge>
  )
}

export function ContainersTable({
  containers,
  showProject,
  busyKey,
  onContainerAction,
  onSelectContainer
}: {
  containers: DockerContainerInfo[]
  showProject: boolean
  busyKey: string | null
  onContainerAction: (container: DockerContainerInfo, action: DockerContainerAction) => void
  onSelectContainer: (containerId: string) => void
}): React.JSX.Element {
  const t = useTranslate()
  if (containers.length === 0) {
    return (
      <p className="py-6 text-center text-xs text-muted-foreground">
        {t('ide.services.noContainers', 'No containers found.')}
      </p>
    )
  }

  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full border-collapse text-left text-xs">
        <thead className="border-b border-border bg-muted/40 text-2xs font-medium text-muted-foreground">
          <tr>
            <th className="px-2.5 py-1.5">{t('ide.services.name', 'Name')}</th>
            <th className="px-2.5 py-1.5">
              {showProject
                ? t('ide.services.project', 'Project')
                : t('ide.services.service', 'Service')}
            </th>
            <th className="px-2.5 py-1.5">{t('ide.services.image', 'Image')}</th>
            <th className="px-2.5 py-1.5">{t('ide.services.state', 'State')}</th>
            <th className="px-2.5 py-1.5">{t('ide.services.ports', 'Ports')}</th>
            <th className="px-2.5 py-1.5">{t('ide.services.status', 'Status')}</th>
            <th className="px-2.5 py-1.5 text-right">{t('ide.services.actions', 'Actions')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/70">
          {containers.map((container) => {
            const isBusy = busyKey === `container:${container.id}`
            const isRunning = container.state === 'running'
            return (
              <tr key={container.id} className="hover:bg-accent/50">
                <td className="max-w-44 truncate px-2.5 py-1.5 font-medium">
                  <button
                    type="button"
                    onClick={() => onSelectContainer(container.id)}
                    className="inline-flex items-center gap-1.5 text-left hover:underline"
                    title={container.name}
                  >
                    <Container className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="truncate">{container.name}</span>
                  </button>
                </td>
                <td className="max-w-32 truncate px-2.5 py-1.5 text-muted-foreground">
                  {showProject
                    ? (container.composeProject ?? '—')
                    : (container.composeService ?? '—')}
                </td>
                <td className="max-w-44 truncate px-2.5 py-1.5 font-mono text-2xs text-muted-foreground">
                  {container.image}
                </td>
                <td className="px-2.5 py-1.5">
                  <ContainerStateBadge container={container} />
                </td>
                <td
                  className="max-w-40 truncate px-2.5 py-1.5 font-mono text-2xs text-muted-foreground"
                  title={container.ports}
                >
                  {container.ports || '—'}
                </td>
                <td className="max-w-40 truncate px-2.5 py-1.5 text-muted-foreground">
                  {container.status || '—'}
                </td>
                <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                  <div className="inline-flex items-center gap-0.5">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          disabled={isBusy}
                          aria-label={
                            isRunning
                              ? t('ide.services.restartContainer', 'Restart container')
                              : t('ide.services.startContainer', 'Start container')
                          }
                          onClick={() =>
                            onContainerAction(container, isRunning ? 'restart' : 'start')
                          }
                        >
                          {isRunning ? <RotateCw /> : <Play />}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top" sideOffset={4}>
                        {isRunning
                          ? t('ide.services.restart', 'Restart')
                          : t('ide.services.start', 'Start')}
                      </TooltipContent>
                    </Tooltip>
                    {isRunning && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            disabled={isBusy}
                            aria-label={t('ide.services.stopContainer', 'Stop container')}
                            onClick={() => onContainerAction(container, 'stop')}
                          >
                            <Square />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent side="top" sideOffset={4}>
                          {t('ide.services.stopAction', 'Stop')}
                        </TooltipContent>
                      </Tooltip>
                    )}
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="ghost-muted-destructive"
                          size="icon-xs"
                          disabled={isBusy}
                          aria-label={t('ide.services.removeContainer', 'Remove container')}
                          onClick={() => onContainerAction(container, 'remove')}
                        >
                          <Trash2 />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top" sideOffset={4}>
                        {t('ide.services.remove', 'Remove')}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
