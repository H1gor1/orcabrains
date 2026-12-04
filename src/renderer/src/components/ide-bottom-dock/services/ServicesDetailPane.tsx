import { Eraser, Loader2, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useLogScrollFollow } from '@/hooks/use-log-scroll-follow'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import type { RunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import type {
  DockerContainerAction,
  DockerContainerInfo,
  DockerServicesSnapshot
} from '../../../../../shared/docker-services/docker-services-contract'
import {
  buildLogsRequestForSelection,
  selectionToKey,
  type ConsoleLogEntry,
  type ServicesTreeSelection
} from './docker-services-tree'
import type { DockerControl } from './docker-service-controls'
import { ServicesContextHeader } from './ServicesContextHeader'
import { ServicesDashboardView } from './ServicesDashboardView'

type ServicesDetailPaneProps = {
  workspace: ServiceWorkspace
  snapshot: DockerServicesSnapshot | null
  selection: ServicesTreeSelection
  runConfigurations: RunConfiguration[]
  activeTab: 'console' | 'dashboard'
  onTabChange: (tab: 'console' | 'dashboard') => void
  consoleEntries: ConsoleLogEntry[]
  logsState: { command: string; output: string; error?: string } | null
  busyKey: string | null
  refreshing: boolean
  logsLoading: boolean
  onRefresh: () => void
  onRefreshLogs: () => void
  onClearConsole: () => void
  onDockerControl: (control: DockerControl, target: ServicesTreeSelection) => void
  onContainerAction: (container: DockerContainerInfo, action: DockerContainerAction) => void
  onSelectContainer: (containerId: string) => void
  onSelectStack: (project: string) => void
}

export function ServicesDetailPane({
  workspace,
  snapshot,
  selection,
  runConfigurations,
  activeTab,
  onTabChange,
  consoleEntries,
  logsState,
  busyKey,
  refreshing,
  logsLoading,
  onRefresh,
  onRefreshLogs,
  onClearConsole,
  onDockerControl,
  onContainerAction,
  onSelectContainer,
  onSelectStack
}: ServicesDetailPaneProps): React.JSX.Element {
  const t = useTranslate()
  const logViewport = useLogScrollFollow<HTMLDivElement>()
  const canFetchLogs =
    snapshot?.available && buildLogsRequestForSelection(workspace, snapshot, selection) !== null

  return (
    <Tabs
      value={activeTab}
      onValueChange={(value) => onTabChange(value === 'dashboard' ? 'dashboard' : 'console')}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-border px-3">
        <TabsList variant="line" size="header">
          <TabsTrigger value="console">{t('ide.services.consoleTab', 'Console')}</TabsTrigger>
          <TabsTrigger value="dashboard">{t('ide.services.dashboardTab', 'Dashboard')}</TabsTrigger>
        </TabsList>

        {activeTab === 'console' && (
          <div className="flex items-center gap-1">
            {canFetchLogs && (
              <Button
                variant="ghost"
                size="xs"
                disabled={logsLoading || !snapshot?.available}
                onClick={onRefreshLogs}
              >
                {logsLoading ? <Loader2 className="animate-spin" /> : <RefreshCw />}
                {t('ide.services.refreshLogs', 'Refresh logs')}
              </Button>
            )}
            <Button
              variant="ghost"
              size="xs"
              disabled={consoleEntries.length === 0 && !logsState}
              onClick={onClearConsole}
            >
              <Eraser />
              {t('ide.services.clearConsole', 'Clear')}
            </Button>
          </div>
        )}
      </div>

      <ServicesContextHeader
        workspace={workspace}
        snapshot={snapshot}
        selection={selection}
        runConfigurations={runConfigurations}
        busyKey={busyKey}
        refreshing={refreshing}
        onRefresh={onRefresh}
        onDockerControl={onDockerControl}
      />

      <TabsContent value="console" className="flex min-h-0 flex-1 flex-col">
        <div
          key={selectionToKey(selection)}
          ref={logViewport}
          tabIndex={0}
          className="scrollbar-sleek min-h-0 flex-1 overflow-auto p-3 font-mono text-xs leading-relaxed select-text"
        >
          {snapshot && !snapshot.available && snapshot.error && (
            <div className="border-status-warning-border bg-status-warning-background text-status-warning-text mb-3 flex items-center justify-between gap-3 rounded-md border px-3 py-2 font-sans text-xs">
              <span>{snapshot.error}</span>
              <Button variant="outline" size="xs" disabled={refreshing} onClick={onRefresh}>
                {t('ide.services.retry', 'Retry')}
              </Button>
            </div>
          )}

          {consoleEntries.map((entry) => (
            <div key={entry.id} className="mb-3 last:mb-0">
              {entry.command && (
                <div className="text-theme-accent mb-1 font-medium break-all">{entry.command}</div>
              )}
              {entry.output && (
                <pre className="break-words whitespace-pre-wrap text-foreground">
                  {entry.output}
                </pre>
              )}
              {entry.error && (
                <pre className="mt-1 break-words whitespace-pre-wrap text-destructive">
                  {entry.error}
                </pre>
              )}
            </div>
          ))}

          {logsState && (
            <div className={cn(consoleEntries.length > 0 && 'mt-3 border-t border-border/60 pt-3')}>
              {logsState.command && (
                <div className="text-theme-accent mb-1 font-medium break-all">
                  {logsState.command}
                </div>
              )}
              {logsState.output ? (
                <pre className="break-words whitespace-pre-wrap text-foreground">
                  {logsState.output}
                </pre>
              ) : (
                !logsState.error && (
                  <p className="text-muted-foreground">
                    {t('ide.services.emptyLogs', 'No container log output.')}
                  </p>
                )
              )}
              {logsState.error && (
                <pre className="mt-1 break-words whitespace-pre-wrap text-destructive">
                  {logsState.error}
                </pre>
              )}
            </div>
          )}

          {consoleEntries.length === 0 && !logsState && !snapshot?.error && (
            <p className="font-sans text-xs text-muted-foreground">
              {canFetchLogs
                ? t(
                    'ide.services.consoleIdle',
                    'Run a Docker action or click Refresh logs to inspect output.'
                  )
                : t(
                    'ide.services.consoleSelectTarget',
                    'Select a Compose stack, service, or container to run commands and view logs.'
                  )}
            </p>
          )}
        </div>
      </TabsContent>

      <TabsContent value="dashboard" className="min-h-0 flex-1 overflow-hidden">
        <div className="scrollbar-sleek h-full overflow-auto p-3">
          <ServicesDashboardView
            workspace={workspace}
            snapshot={snapshot}
            selection={selection}
            runConfigurations={runConfigurations}
            busyKey={busyKey}
            onContainerAction={onContainerAction}
            onSelectContainer={onSelectContainer}
            onSelectStack={onSelectStack}
          />
        </div>
      </TabsContent>
    </Tabs>
  )
}
