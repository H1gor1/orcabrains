import { Play, Square, Terminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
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
  DockerContainerAction,
  DockerContainerInfo,
  DockerServicesSnapshot
} from '../../../../../shared/docker-services/docker-services-contract'
import { ContainersTable } from './ContainersTable'
import { dockerStateLabel } from './docker-service-status'
import {
  composeServiceContainers,
  findSelectedComposeStack,
  findSelectedContainer,
  type ServicesTreeSelection
} from './docker-services-tree'

type ServicesDashboardViewProps = {
  workspace: ServiceWorkspace
  snapshot: DockerServicesSnapshot | null
  selection: ServicesTreeSelection
  runConfigurations: RunConfiguration[]
  busyKey: string | null
  onContainerAction: (container: DockerContainerInfo, action: DockerContainerAction) => void
  onSelectContainer: (containerId: string) => void
  onSelectStack: (project: string) => void
}

export function ServicesDashboardView({
  workspace,
  snapshot,
  selection,
  runConfigurations,
  busyKey,
  onContainerAction,
  onSelectContainer,
  onSelectStack
}: ServicesDashboardViewProps): React.JSX.Element {
  const t = useTranslate()
  const runs = useServiceRuns()

  if (selection.kind === 'compose-stack' || selection.kind === 'compose-service') {
    const stack = findSelectedComposeStack(snapshot, selection)
    if (!stack) {
      return (
        <p className="py-6 text-center text-xs text-muted-foreground">
          {t('ide.services.stackNotFound', 'Compose stack is no longer present.')}
        </p>
      )
    }
    return (
      <div className="space-y-3">
        {stack.configFiles.length > 0 && (
          <div className="truncate font-mono text-2xs text-muted-foreground">
            {stack.configFiles.join(', ')}
          </div>
        )}
        <ContainersTable
          containers={
            selection.kind === 'compose-service'
              ? composeServiceContainers(stack, selection.service)
              : stack.containers
          }
          showProject={false}
          busyKey={busyKey}
          onContainerAction={onContainerAction}
          onSelectContainer={onSelectContainer}
        />
      </div>
    )
  }

  if (selection.kind === 'containers-folder') {
    return (
      <ContainersTable
        containers={snapshot?.allContainers ?? []}
        showProject
        busyKey={busyKey}
        onContainerAction={onContainerAction}
        onSelectContainer={onSelectContainer}
      />
    )
  }

  if (selection.kind === 'container') {
    const container = findSelectedContainer(snapshot, selection)
    if (!container) {
      return (
        <p className="py-6 text-center text-xs text-muted-foreground">
          {t('ide.services.containerNotFound', 'Container is no longer present.')}
        </p>
      )
    }
    const rows: [string, string][] = [
      [t('ide.services.containerId', 'Container ID'), container.id],
      [t('ide.services.name', 'Name'), container.name],
      [t('ide.services.image', 'Image'), container.image],
      [t('ide.services.state', 'State'), dockerStateLabel(container.state, t)],
      [t('ide.services.status', 'Status'), container.status || '—'],
      [t('ide.services.ports', 'Ports'), container.ports || '—'],
      [t('ide.services.composeProject', 'Compose Project'), container.composeProject || '—'],
      [t('ide.services.composeService', 'Compose Service'), container.composeService || '—']
    ]
    return (
      <div className="overflow-hidden rounded-md border border-border">
        <dl className="divide-y divide-border/70 text-xs">
          {rows.map(([label, value]) => (
            <div key={label} className="grid grid-cols-[140px_1fr] gap-2 px-3 py-1.5">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="truncate font-mono text-2xs" title={value}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      </div>
    )
  }

  if (selection.kind === 'images-folder' || selection.kind === 'image') {
    const images = snapshot?.images ?? []
    const visibleImages =
      selection.kind === 'image' ? images.filter((img) => img.id === selection.imageId) : images
    if (visibleImages.length === 0) {
      return (
        <p className="py-6 text-center text-xs text-muted-foreground">
          {t('ide.services.noImages', 'No Docker images found.')}
        </p>
      )
    }
    return (
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="border-b border-border bg-muted/40 text-2xs font-medium text-muted-foreground">
            <tr>
              <th className="px-2.5 py-1.5">{t('ide.services.repository', 'Repository')}</th>
              <th className="px-2.5 py-1.5">{t('ide.services.tag', 'Tag')}</th>
              <th className="px-2.5 py-1.5">{t('ide.services.imageId', 'Image ID')}</th>
              <th className="px-2.5 py-1.5">{t('ide.services.size', 'Size')}</th>
              <th className="px-2.5 py-1.5">{t('ide.services.created', 'Created')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {visibleImages.map((image) => (
              <tr
                key={`${image.id}-${image.repository}-${image.tag}`}
                className="hover:bg-accent/50"
              >
                <td className="px-2.5 py-1.5 font-medium">{image.repository}</td>
                <td className="px-2.5 py-1.5 font-mono text-2xs text-muted-foreground">
                  {image.tag}
                </td>
                <td className="px-2.5 py-1.5 font-mono text-2xs text-muted-foreground">
                  {image.id}
                </td>
                <td className="px-2.5 py-1.5 text-muted-foreground">{image.size}</td>
                <td className="px-2.5 py-1.5 text-muted-foreground">{image.createdSince}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
  }

  if (selection.kind === 'run-root' || selection.kind === 'run-config') {
    const visibleConfigs =
      selection.kind === 'run-config'
        ? runConfigurations.filter((cfg) => cfg.id === selection.configId)
        : runConfigurations
    if (visibleConfigs.length === 0) {
      return (
        <p className="py-6 text-center text-xs text-muted-foreground">
          {t('ide.services.noRunConfigs', 'No saved run configurations.')}
        </p>
      )
    }
    return (
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="border-b border-border bg-muted/40 text-2xs font-medium text-muted-foreground">
            <tr>
              <th className="px-2.5 py-1.5">{t('ide.services.name', 'Name')}</th>
              <th className="px-2.5 py-1.5">{t('ide.services.commandColumn', 'Command')}</th>
              <th className="px-2.5 py-1.5">{t('ide.services.directory', 'Directory')}</th>
              <th className="px-2.5 py-1.5">{t('ide.services.status', 'Status')}</th>
              <th className="px-2.5 py-1.5 text-right">{t('ide.services.actions', 'Actions')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border/70">
            {visibleConfigs.map((config) => {
              const run = runs[serviceRunKey(workspace, config.id)]
              const active = serviceRunIsActive(run)
              const tabId = run?.tabId
              return (
                <tr key={config.id} className="hover:bg-accent/50">
                  <td className="px-2.5 py-1.5 font-medium">{config.name}</td>
                  <td className="max-w-52 truncate px-2.5 py-1.5 font-mono text-2xs text-muted-foreground">
                    {config.java?.jar || config.java?.mainClass || config.command}
                  </td>
                  <td className="px-2.5 py-1.5 font-mono text-2xs text-muted-foreground">
                    {config.directory || '.'}
                  </td>
                  <td className="px-2.5 py-1.5 text-muted-foreground">
                    {run?.status ?? t('ide.services.idle', 'idle')}
                  </td>
                  <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      {tabId && (
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => {
                            const state = useAppStore.getState()
                            state.setActiveTab(tabId)
                            state.setActiveTabType('terminal', workspace.worktreeId)
                          }}
                        >
                          <Terminal />
                          {t('ide.services.terminal', 'Terminal')}
                        </Button>
                      )}
                      {config.command && (
                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => {
                            if (active && run) {
                              stopServiceRun(run)
                            } else {
                              void runServiceConfiguration(workspace, config)
                            }
                          }}
                        >
                          {active ? <Square /> : <Play />}
                          {active
                            ? t('ide.services.stopAction', 'Stop')
                            : t('ide.services.run', 'Run')}
                        </Button>
                      )}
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

  const stacks = snapshot?.composeStacks ?? []
  const runningContainers =
    snapshot?.allContainers.filter((container) => container.state === 'running').length ?? 0

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <div className="rounded-md border border-border bg-card/40 px-3 py-2">
          <div className="text-2xs text-muted-foreground">
            {t('ide.services.dockerEngine', 'Docker Engine')}
          </div>
          <div className="mt-0.5 font-mono text-xs font-medium">
            {snapshot?.available
              ? (snapshot.dockerVersion ?? t('ide.services.connected', 'Connected'))
              : t('ide.services.unavailable', 'Unavailable')}
          </div>
        </div>
        <div className="rounded-md border border-border bg-card/40 px-3 py-2">
          <div className="text-2xs text-muted-foreground">
            {t('ide.services.composeStacks', 'Compose Stacks')}
          </div>
          <div className="mt-0.5 font-mono text-xs font-medium">{stacks.length}</div>
        </div>
        <div className="rounded-md border border-border bg-card/40 px-3 py-2">
          <div className="text-2xs text-muted-foreground">
            {t('ide.services.runningContainers', 'Running Containers')}
          </div>
          <div className="mt-0.5 font-mono text-xs font-medium">
            {runningContainers} / {snapshot?.allContainers.length ?? 0}
          </div>
        </div>
        <div className="rounded-md border border-border bg-card/40 px-3 py-2">
          <div className="text-2xs text-muted-foreground">{t('ide.services.images', 'Images')}</div>
          <div className="mt-0.5 font-mono text-xs font-medium">{snapshot?.images.length ?? 0}</div>
        </div>
      </div>

      {stacks.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b border-border bg-muted/40 text-2xs font-medium text-muted-foreground">
              <tr>
                <th className="px-2.5 py-1.5">{t('ide.services.stack', 'Stack')}</th>
                <th className="px-2.5 py-1.5">{t('ide.services.running', 'Running')}</th>
                <th className="px-2.5 py-1.5">{t('ide.services.configFiles', 'Config Files')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              {stacks.map((stack) => (
                <tr key={stack.project} className="hover:bg-accent/50">
                  <td className="px-2.5 py-1.5 font-medium">
                    <button
                      type="button"
                      onClick={() => onSelectStack(stack.project)}
                      className="hover:underline"
                    >
                      {t('ide.services.dockerComposeStack', 'Docker-compose: {{name}}', {
                        name: stack.name
                      })}
                    </button>
                  </td>
                  <td className="px-2.5 py-1.5 font-mono text-2xs text-muted-foreground">
                    {stack.runningCount}/{stack.totalCount}
                  </td>
                  <td className="max-w-72 truncate px-2.5 py-1.5 font-mono text-2xs text-muted-foreground">
                    {stack.configFiles.join(', ') || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
