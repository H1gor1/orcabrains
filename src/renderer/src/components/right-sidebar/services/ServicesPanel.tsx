import { useEffect, useId, useRef, useState } from 'react'
import { ChevronRight, Plus } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import NodeDebugPanel from '@/components/ide-debug/NodeDebugPanel'
import type { DebugRuntime } from '@/components/ide-debug/DebugSession'
import { createNonSecureContextUuid } from '../../../../../shared/identifiers/non-secure-context-uuid'
import { isWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import { ProjectModulesSection } from './ProjectModulesSection'
import { JavaDebugPanel } from './JavaDebugPanel'
import { javaModuleTarget } from './java-launch-configuration'
import { RunConfigurationForm } from './RunConfigurationForm'
import { RunConfigurationRow } from './RunConfigurationRow'
import { forgetServiceRun, serviceRunKey } from './run-service-configuration'
import {
  readRunConfigurations,
  updateRunConfiguration,
  type RunConfiguration
} from './run-configuration-storage'
import { resolveServiceWorkspace, type ServiceWorkspace } from './service-workspace'

export default function ServicesPanel(): React.JSX.Element {
  const t = useTranslate()
  const worktree = useActiveWorktree()
  const workspace = useAppStore(
    useShallow((state) =>
      worktree?.path ? resolveServiceWorkspace(state, worktree.id, worktree.path) : null
    )
  )
  if (!workspace) {
    return (
      <p className="px-3 py-3 text-sm text-muted-foreground">
        {worktree
          ? t('ide.services.unknownHost', 'Could not determine the workspace host.')
          : t('ide.services.selectWorkspace', 'Select a workspace to use Services.')}
      </p>
    )
  }
  return <WorkspaceServices key={workspace.key} workspace={workspace} />
}

function WorkspaceServices({ workspace }: { workspace: ServiceWorkspace }): React.JSX.Element {
  const t = useTranslate()
  const runtimeId = useId()
  const debugAllowed =
    !workspace.environmentId && !workspace.connectionId && !isWslUncPath(workspace.path)
  const javaAvailable = debugAllowed && Boolean(window.api.javaDebug)
  const nodeAvailable = debugAllowed && Boolean(window.api.nodeDebug)
  const [configurations, setConfigurations] = useState(() => readRunConfigurations(workspace.key))
  const [draft, setDraft] = useState<RunConfiguration | null>(null)
  const [error, setError] = useState('')
  const [debugOpen, setDebugOpen] = useState(javaAvailable)
  const [runtime, setRuntime] = useState<DebugRuntime>(
    javaAvailable || !nodeAvailable ? 'java' : 'node'
  )
  const [debugId, setDebugId] = useState<string | null>(null)
  const debugTrigger = useRef<HTMLButtonElement>(null)
  const debugConfiguration = configurations.find(
    (configuration) => configuration.id === debugId && configuration[runtime]
  )
  const nodeTarget = debugConfiguration?.node && {
    ...debugConfiguration.node,
    cwd: debugConfiguration.directory
  }
  const javaTarget = debugConfiguration?.java && {
    ...debugConfiguration.java,
    cwd: debugConfiguration.directory || '.'
  }
  useEffect(() => {
    if (debugId && debugOpen) {
      debugTrigger.current?.scrollIntoView({ block: 'nearest' })
    }
  }, [debugId, debugOpen])

  function edit(configuration: RunConfiguration | null): void {
    setError('')
    setDraft(configuration)
  }

  function configure(name = '', directory = '', command = ''): void {
    edit({ id: createNonSecureContextUuid(), name, directory, command })
  }

  function configureJava(name = '', directory = '', kind?: 'Maven' | 'Gradle'): void {
    edit({
      id: createNonSecureContextUuid(),
      name,
      directory,
      command: '',
      java: javaModuleTarget(kind)
    })
  }

  function save(id: string, configuration?: RunConfiguration): void {
    try {
      setConfigurations(updateRunConfiguration(workspace.key, id, configuration))
      if (!configuration) {
        forgetServiceRun(serviceRunKey(workspace, id))
      }
      edit(null)
    } catch {
      setError(t('ide.services.saveFailed', 'Could not save run configurations on this desktop.'))
    }
  }

  return (
    <div className="scrollbar-sleek h-full overflow-y-auto">
      <section className="border-b px-2 py-2">
        <div className="flex min-h-7 items-center justify-between gap-1 px-1">
          <h2 className="pl-5 text-sm font-medium">
            {t('ide.services.runConfigurations', 'Run configurations')}
          </h2>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => (javaAvailable ? configureJava() : configure())}
          >
            <Plus />
            {t('ide.services.add', 'Add')}
          </Button>
        </div>
        {draft && (
          <RunConfigurationForm
            key={draft.id}
            configuration={draft}
            javaAvailable={javaAvailable}
            onSave={(configuration) => save(configuration.id, configuration)}
            onCancel={() => edit(null)}
          />
        )}
        {error && (
          <p className="px-2 py-1 text-xs text-destructive" role="alert">
            {error}
          </p>
        )}
        {!draft && configurations.length === 0 && (
          <p className="px-2 py-1.5 text-xs text-muted-foreground">
            {javaAvailable
              ? t(
                  'ide.services.noSavedConfigurations',
                  'Save a Java application or a shell command.'
                )
              : t(
                  'ide.services.noConfigurations',
                  'Add a command to run it in a workspace terminal.'
                )}
          </p>
        )}
        <ul>
          {configurations.map((configuration) => {
            const configurationRuntime =
              configuration.java && javaAvailable
                ? 'java'
                : configuration.node && nodeAvailable
                  ? 'node'
                  : null
            return (
              <RunConfigurationRow
                key={configuration.id}
                workspace={workspace}
                configuration={configuration}
                onEdit={() => edit(configuration)}
                onRemove={() => save(configuration.id)}
                onDebug={
                  configurationRuntime
                    ? () => {
                        setDebugId(configuration.id)
                        setRuntime(configurationRuntime)
                        setDebugOpen(true)
                      }
                    : undefined
                }
              />
            )
          })}
        </ul>
      </section>
      <ProjectModulesSection
        workspace={workspace}
        onConfigure={configure}
        onConfigureJava={javaAvailable ? configureJava : undefined}
      />
      <section className="px-2 py-2">
        <Collapsible open={debugOpen} onOpenChange={setDebugOpen}>
          <CollapsibleTrigger ref={debugTrigger} variant="row">
            <span className="flex items-center gap-1.5 pl-1">
              <ChevronRight className="size-3.5 group-data-[state=open]:rotate-90" />
              {t('ide.services.debug', 'Debug')}
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent>
            {javaAvailable && nodeAvailable && (
              <div className="space-y-1 px-3 pt-2">
                <Label htmlFor={runtimeId} variant="settings">
                  {t('ide.debug.runtime', 'Runtime')}
                </Label>
                <Select
                  value={runtime}
                  onValueChange={(value) => {
                    setRuntime(value === 'node' ? 'node' : 'java')
                    setDebugId(null)
                  }}
                >
                  <SelectTrigger id={runtimeId} size="xs" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="java">{t('ide.debug.java.runtimeName', 'Java')}</SelectItem>
                    <SelectItem value="node">
                      {t('ide.debug.nodeRuntimeName', 'Node.js')}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            )}
            {debugConfiguration && (
              <div className="flex items-center justify-between gap-2 px-3 pt-1">
                <span className="truncate text-xs text-muted-foreground">
                  {debugConfiguration.name}
                </span>
                <Button size="xs" variant="ghost" onClick={() => setDebugId(null)}>
                  {t('ide.services.manualLaunch', 'Configure manually')}
                </Button>
              </div>
            )}
            {javaAvailable || nodeAvailable ? (
              runtime === 'java' ? (
                <JavaDebugPanel
                  worktreePath={workspace.path}
                  worktreeId={workspace.worktreeId}
                  target={javaTarget}
                />
              ) : (
                <NodeDebugPanel
                  worktreePath={workspace.path}
                  worktreeId={workspace.worktreeId}
                  target={nodeTarget}
                />
              )
            ) : (
              <p className="px-3 py-2 text-xs text-muted-foreground">
                {debugAllowed
                  ? t('ide.debug.unavailable', 'Debugging is unavailable on this host.')
                  : t(
                      'ide.debug.desktopOnly',
                      'Debugging is available in local desktop workspaces.'
                    )}
              </p>
            )}
          </CollapsibleContent>
        </Collapsible>
      </section>
    </div>
  )
}
