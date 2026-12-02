import { Bug, Ellipsis, Play, Square, Terminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import {
  runServiceConfiguration,
  serviceRunIsActive,
  serviceRunKey,
  stopServiceRun,
  useServiceRuns
} from './run-service-configuration'
import type { RunConfiguration } from './run-configuration-storage'
import type { ServiceWorkspace } from './service-workspace'

export function RunConfigurationRow({
  workspace,
  configuration,
  onEdit,
  onRemove,
  onDebug
}: {
  workspace: ServiceWorkspace
  configuration: RunConfiguration
  onEdit: () => void
  onRemove: () => void
  onDebug?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const key = serviceRunKey(workspace, configuration.id)
  const run = useServiceRuns((runs) => runs[key])
  const tabId = run?.tabId
  const terminalExists = useAppStore((state) =>
    tabId ? state.tabsByWorktree[workspace.worktreeId]?.some((tab) => tab.id === tabId) : false
  )
  const active = serviceRunIsActive(run)
  const detail = configuration.java?.jar || configuration.java?.mainClass || configuration.command
  let status: string | undefined
  switch (run?.status) {
    case 'starting':
      status = t('ide.services.starting', 'Opening terminal…')
      break
    case 'active':
      status = t('ide.services.active', 'Terminal active')
      break
    case 'opened':
      status = t('ide.services.opened', 'Opened on host')
      break
    case 'finished':
      status =
        run.exitCode === null
          ? t('ide.services.finished', 'Finished')
          : t('ide.services.exitCode', 'Exited with code {{code}}', { code: run.exitCode })
      break
    case 'closed':
      status = t('ide.services.closed', 'Terminal closed')
      break
    case 'failed':
      break
  }

  return (
    <li className="rounded-md px-2 py-1.5 hover:bg-accent">
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium" title={configuration.name}>
            {configuration.name}
          </div>
          <div className="truncate font-mono text-xs text-muted-foreground" title={detail}>
            {detail}
          </div>
          <div
            className="truncate font-mono text-2xs text-muted-foreground"
            title={configuration.directory}
          >
            {configuration.directory || '.'}
          </div>
        </div>
        {terminalExists && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t('ide.services.showOutput', 'Show terminal output')}
                onClick={() => {
                  const state = useAppStore.getState()
                  if (tabId) {
                    state.setActiveTab(tabId)
                    state.setActiveTabType('terminal', workspace.worktreeId)
                  }
                }}
              >
                <Terminal />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('ide.services.showOutput', 'Show terminal output')}</TooltipContent>
          </Tooltip>
        )}
        {(active || configuration.command) && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={
                  active
                    ? t('ide.services.stop', 'Stop and close terminal')
                    : t('ide.services.run', 'Run')
                }
                disabled={active && !terminalExists}
                onClick={() => {
                  if (active && run) {
                    stopServiceRun(run)
                  } else {
                    void runServiceConfiguration(workspace, configuration)
                  }
                }}
              >
                {active ? <Square /> : <Play />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {active
                ? t('ide.services.stop', 'Stop and close terminal')
                : t('ide.services.run', 'Run')}
            </TooltipContent>
          </Tooltip>
        )}
        {onDebug && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={t('ide.services.openDebug', 'Open in Debug')}
                onClick={onDebug}
              >
                <Bug />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('ide.services.openDebug', 'Open in Debug')}</TooltipContent>
          </Tooltip>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={t('ide.services.configurationActions', 'Configuration actions')}
            >
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={onEdit}>{t('ide.services.edit', 'Edit')}</DropdownMenuItem>
            <DropdownMenuItem variant="destructive" disabled={active} onSelect={onRemove}>
              {t('ide.services.remove', 'Remove')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div aria-live="polite" className="text-xs text-muted-foreground">
        {status}
        {run?.status === 'failed' && <p className="break-words text-destructive">{run.message}</p>}
      </div>
    </li>
  )
}
