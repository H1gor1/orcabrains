import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pencil } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '@/store'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { useTranslate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { Button } from '@/components/ui/button'
import type { DebugRuntime } from '@/components/ide-debug/DebugSession'
import { EMPTY_NODE_BREAKPOINTS, useNodeBreakpoints } from '@/components/ide-debug/node-breakpoints'
import {
  inferRunConfigurationKind,
  isDebuggableRunConfiguration,
  type RunConfiguration
} from '@/components/right-sidebar/services/run-configuration-storage'
import {
  CURRENT_FILE_CONFIGURATION_ID,
  EMPTY_RUN_CONFIGURATIONS,
  useRunConfigurationsStore
} from '@/components/ide-run-toolbar/run-configuration-store'
import {
  resolveServiceWorkspace,
  type ServiceWorkspace
} from '@/components/right-sidebar/services/service-workspace'
import { createJavaLaunchDraft } from '@/components/right-sidebar/services/java-launch-configuration'
import { isWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import type {
  NodeDebugCommand,
  NodeDebugSnapshot
} from '../../../../../shared/ide-debug/node-debug-contract'
import { useIdeBottomDockStore } from '../ide-bottom-dock-state'
import {
  BREAKPOINT_EXTENSIONS,
  formatDebugError,
  isDebugSessionActive,
  launchDebugTarget,
  parseDebugBreakpoints
} from './debug-session-launch'
import { IdeDebugPanels } from './IdeDebugPanels'
import { IdeDebugToolbar } from './IdeDebugToolbar'
import { useJavaEditorBreakpointSync } from './use-java-editor-breakpoint-sync'

export function IdeDebugToolWindow(): React.JSX.Element {
  const t = useTranslate()
  const worktree = useActiveWorktree()
  const workspace = useAppStore(
    useShallow((state) =>
      worktree?.path ? resolveServiceWorkspace(state, worktree.id, worktree.path) : null
    )
  )

  if (!workspace) {
    return (
      <p className="px-4 py-3 text-xs text-muted-foreground">
        {t('ide.debug.selectWorkspace', 'Select a workspace to use Debug.')}
      </p>
    )
  }

  return <WorkspaceDebugToolWindow key={workspace.key} workspace={workspace} />
}

function WorkspaceDebugToolWindow({
  workspace
}: {
  workspace: ServiceWorkspace
}): React.JSX.Element {
  const t = useTranslate()
  const debugAllowed =
    !workspace.environmentId && !workspace.connectionId && !isWslUncPath(workspace.path)
  const javaAvailable = debugAllowed && Boolean(window.api.javaDebug)
  const nodeAvailable = debugAllowed && Boolean(window.api.nodeDebug)

  const ensureWorkspaceLoaded = useRunConfigurationsStore((s) => s.ensureWorkspaceLoaded)
  const openEditDialog = useRunConfigurationsStore((s) => s.openEditDialog)
  useEffect(() => {
    ensureWorkspaceLoaded(workspace.key)
  }, [ensureWorkspaceLoaded, workspace.key])

  const configurations = useRunConfigurationsStore(
    (s) => s.configurationsByWorkspace[workspace.key] ?? EMPTY_RUN_CONFIGURATIONS
  )
  const toolbarSelectedId = useRunConfigurationsStore(
    (s) => s.selectedIdByWorkspace[workspace.key] ?? null
  )

  const pendingDebugRequest = useIdeBottomDockStore((s) => s.pendingDebugRequest)
  const clearPendingDebugRequest = useIdeBottomDockStore((s) => s.clearPendingDebugRequest)
  const setActiveDebugSession = useIdeBottomDockStore((s) => s.setActiveDebugSession)

  const debuggableConfigurations = useMemo(
    () => configurations.filter((entry) => isDebuggableRunConfiguration(entry)),
    [configurations]
  )

  const [pinnedConfigId, setPinnedConfigId] = useState<string | null>(() => {
    const initial = debuggableConfigurations.find((entry) => entry.id === toolbarSelectedId)
    return initial?.id ?? debuggableConfigurations[0]?.id ?? null
  })
  const [manualRuntime, setManualRuntime] = useState<DebugRuntime>(
    javaAvailable || !nodeAvailable ? 'java' : 'node'
  )
  const [manualJavaDraft, setManualJavaDraft] = useState(() => createJavaLaunchDraft())
  const [manualJavaDir, setManualJavaDir] = useState('')
  const [manualNodeEntry, setManualNodeEntry] = useState('')
  const [breakpointText, setBreakpointText] = useState('')
  const [snapshot, setSnapshot] = useState<NodeDebugSnapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [needsEditConfigId, setNeedsEditConfigId] = useState<string | null>(null)

  const actionInProgress = useRef(false)
  const actionVersion = useRef(0)

  const storedBreakpoints = useNodeBreakpoints(
    (state) => state.byWorkspace[workspace.worktreeId] ?? EMPTY_NODE_BREAKPOINTS
  )

  const pinnedConfig = useMemo(
    () =>
      pinnedConfigId && pinnedConfigId !== CURRENT_FILE_CONFIGURATION_ID
        ? (debuggableConfigurations.find((entry) => entry.id === pinnedConfigId) ?? null)
        : null,
    [debuggableConfigurations, pinnedConfigId]
  )

  const runtime: DebugRuntime = pinnedConfig
    ? inferRunConfigurationKind(pinnedConfig) === 'node'
      ? 'node'
      : 'java'
    : manualRuntime

  const api = runtime === 'java' ? window.api.javaDebug : window.api.nodeDebug
  const active = isDebugSessionActive(snapshot)
  const paused = snapshot?.status === 'paused'
  const status = snapshot?.status
  useJavaEditorBreakpointSync(
    workspace.worktreeId,
    runtime === 'java' && active && status !== 'stopping',
    setError
  )
  const executionFrame = runtime === 'java' && paused ? snapshot.frames[0] : undefined

  const parsedManualBreakpoints = useMemo(
    () => parseDebugBreakpoints(breakpointText),
    [breakpointText]
  )
  const extension = BREAKPOINT_EXTENSIONS[runtime]
  const editorBreakpointsCount = useMemo(
    () => storedBreakpoints.filter(({ file }) => extension.test(file)).length,
    [extension, storedBreakpoints]
  )
  const wrongBreakpointExtension = parsedManualBreakpoints?.some(
    ({ file }) => !extension.test(file)
  )

  useEffect(() => {
    setActiveDebugSession(
      workspace.worktreeId,
      status && status !== 'failed' && status !== 'exited'
        ? {
            runtime,
            configurationId: pinnedConfigId,
            status,
            executionLocation: executionFrame?.file
              ? { file: executionFrame.file, line: executionFrame.line }
              : undefined
          }
        : null
    )
  }, [executionFrame, pinnedConfigId, runtime, setActiveDebugSession, status, workspace.worktreeId])

  useEffect(() => {
    return () => {
      setActiveDebugSession(workspace.worktreeId, null)
    }
  }, [setActiveDebugSession, workspace.worktreeId])

  useEffect(() => {
    if (!api) {
      setSnapshot(null)
      return
    }
    let disposed = false
    let reading = false
    const read = (): void => {
      if (reading || actionInProgress.current) {
        return
      }
      reading = true
      const version = actionVersion.current
      void api
        .read(workspace.worktreeId)
        .then(
          (next) => {
            if (!disposed && version === actionVersion.current) {
              setSnapshot(next)
            }
          },
          (failure) => {
            if (!disposed && version === actionVersion.current) {
              setError(formatDebugError(failure))
            }
          }
        )
        .finally(() => {
          reading = false
        })
    }

    if (!active) {
      read()
      return () => {
        disposed = true
      }
    }

    const stopPolling = installWindowVisibilityInterval({
      run: read,
      intervalMs: 350,
      slowWhileUnfocused: true
    })
    return () => {
      disposed = true
      stopPolling()
    }
  }, [active, api, workspace.worktreeId])

  const invokeAction = useCallback(
    async (
      targetApi: Pick<NonNullable<typeof api>, 'read'>,
      action: () => Promise<void>
    ): Promise<void> => {
      if (actionInProgress.current) {
        return
      }
      actionInProgress.current = true
      actionVersion.current++
      setBusy(true)
      setError('')
      await Promise.resolve()
        .then(action)
        .then(() => targetApi.read(workspace.worktreeId))
        .then(setSnapshot, (failure) => setError(formatDebugError(failure)))
        .finally(() => {
          actionInProgress.current = false
          setBusy(false)
        })
    },
    [workspace.worktreeId]
  )

  const handleLaunch = useCallback(
    async (targetRuntime: DebugRuntime, config: RunConfiguration | null, isCurrentFile = false) => {
      setNeedsEditConfigId(null)
      const outcome = await launchDebugTarget({
        workspace,
        targetRuntime,
        config,
        isCurrentFile,
        debugAllowed,
        storedBreakpoints,
        manualBreakpoints: parsedManualBreakpoints,
        manualJavaDraft,
        manualJavaDir,
        manualNodeEntry,
        t,
        invokeAction
      })
      if (!outcome.started) {
        setError(outcome.error)
        if (outcome.editConfigId) {
          setNeedsEditConfigId(outcome.editConfigId)
        }
      }
    },
    [
      debugAllowed,
      invokeAction,
      manualJavaDir,
      manualJavaDraft,
      manualNodeEntry,
      parsedManualBreakpoints,
      storedBreakpoints,
      t,
      workspace
    ]
  )

  useEffect(() => {
    if (!pendingDebugRequest) {
      return
    }
    const request = pendingDebugRequest
    clearPendingDebugRequest(request.nonce)
    setPinnedConfigId(request.configurationId)
    setManualRuntime(request.runtime)
    setError('')
    setNeedsEditConfigId(null)

    if (!request.autoStart) {
      return
    }
    const isCurrentFile = request.configurationId === CURRENT_FILE_CONFIGURATION_ID
    const config =
      !isCurrentFile && request.configurationId
        ? (configurations.find((entry) => entry.id === request.configurationId) ?? null)
        : null
    void handleLaunch(request.runtime, config, isCurrentFile)
  }, [clearPendingDebugRequest, configurations, handleLaunch, pendingDebugRequest])

  function sendCommand(name: NodeDebugCommand): void {
    if (!api) {
      return
    }
    void invokeAction(api, () => api.command(workspace.worktreeId, name))
  }

  const canStart =
    Boolean(api) &&
    debugAllowed &&
    Boolean(parsedManualBreakpoints) &&
    !wrongBreakpointExtension &&
    !active &&
    !busy

  if (!javaAvailable && !nodeAvailable) {
    return (
      <div className="flex h-full items-center justify-center p-4">
        <p className="text-xs text-muted-foreground">
          {debugAllowed
            ? t('ide.debug.unavailable', 'Debugging is unavailable on this host.')
            : t('ide.debug.desktopOnly', 'Debugging is available in local desktop workspaces.')}
        </p>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <IdeDebugToolbar
        pinnedConfigId={pinnedConfigId}
        pinnedConfig={pinnedConfig}
        debuggableConfigurations={debuggableConfigurations}
        manualRuntime={manualRuntime}
        javaAvailable={javaAvailable}
        nodeAvailable={nodeAvailable}
        active={active}
        paused={paused}
        busy={busy}
        canStart={canStart}
        snapshot={snapshot}
        onSelectConfig={(id) => {
          setError('')
          setNeedsEditConfigId(null)
          setPinnedConfigId(id)
        }}
        onSelectRuntime={(next) => {
          setError('')
          setManualRuntime(next)
        }}
        onStartOrRerun={() => {
          const isCurrentFile = pinnedConfigId === CURRENT_FILE_CONFIGURATION_ID
          if (active && api) {
            void invokeAction(api, () => api.command(workspace.worktreeId, 'stop')).then(() =>
              handleLaunch(runtime, pinnedConfig, isCurrentFile)
            )
          } else {
            void handleLaunch(runtime, pinnedConfig, isCurrentFile)
          }
        }}
        onCommand={sendCommand}
        onEditConfiguration={(configId) => openEditDialog(workspace.key, { configId })}
      />

      {(error || snapshot?.error) && (
        <div
          role="alert"
          className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-destructive/10 px-3 py-1.5 text-xs text-destructive"
        >
          <span className="min-w-0 break-words">{error || snapshot?.error}</span>
          {(needsEditConfigId || pinnedConfig) && (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() =>
                openEditDialog(workspace.key, {
                  configId: needsEditConfigId ?? pinnedConfig?.id ?? null
                })
              }
            >
              <Pencil />
              {t('ide.debug.editConfiguration', 'Edit Configuration')}
            </Button>
          )}
        </div>
      )}

      <IdeDebugPanels
        worktreeId={workspace.worktreeId}
        worktreePath={workspace.path}
        runtime={runtime}
        pinnedConfig={pinnedConfig}
        snapshot={snapshot}
        paused={paused}
        disabled={active || busy}
        manualJavaDir={manualJavaDir}
        manualJavaDraft={manualJavaDraft}
        manualNodeEntry={manualNodeEntry}
        breakpointText={breakpointText}
        parsedManualBreakpoints={parsedManualBreakpoints}
        wrongBreakpointExtension={wrongBreakpointExtension}
        editorBreakpointsCount={editorBreakpointsCount}
        onChangeManualJavaDir={setManualJavaDir}
        onChangeManualJavaDraft={setManualJavaDraft}
        onChangeManualNodeEntry={setManualNodeEntry}
        onChangeBreakpointText={setBreakpointText}
      />
    </div>
  )
}
