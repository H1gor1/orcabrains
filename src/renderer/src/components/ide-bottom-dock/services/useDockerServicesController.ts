import { useCallback, useEffect, useRef, useState } from 'react'
import {
  readRunConfigurations,
  type RunConfiguration
} from '@/components/right-sidebar/services/run-configuration-storage'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import {
  DOCKER_SERVICES_FOCUS_STACK_EVENT,
  type DockerServicesApi,
  type DockerServicesSnapshot
} from '../../../../../shared/docker-services/docker-services-contract'
import {
  buildAllExpandedNodeIds,
  buildLogsRequestForSelection,
  findSelectedComposeStack,
  findSelectedContainer,
  matchesFocusTarget,
  readFocusStackDetail,
  resolveDefaultSelection,
  selectionToKey,
  type ConsoleLogEntry,
  type LogsEntry,
  type ServicesTreeSelection
} from './docker-services-tree'
import { useDockerLiveLogsRefresh } from './useDockerLiveLogsRefresh'
import { useDockerServicesActions } from './useDockerServicesActions'

export function useDockerServicesController(workspace: ServiceWorkspace, api: DockerServicesApi) {
  const [snapshot, setSnapshot] = useState<DockerServicesSnapshot | null>(null)
  const [runConfigurations, setRunConfigurations] = useState<RunConfiguration[]>(() =>
    readRunConfigurations(workspace.key)
  )
  const [selection, setSelection] = useState<ServicesTreeSelection>({ kind: 'docker-root' })
  const [expandedIds, setExpandedIds] = useState<Set<string>>(
    () => new Set(['docker', 'containers', 'run'])
  )
  const [activeTab, setActiveTab] = useState<'console' | 'dashboard'>('console')
  const [refreshing, setRefreshing] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [logsLoading, setLogsLoading] = useState(false)
  const [consoleByKey, setConsoleByKey] = useState<Record<string, ConsoleLogEntry[]>>({})
  const [logsByKey, setLogsByKey] = useState<Record<string, LogsEntry>>({})
  const [inspectError, setInspectError] = useState<string | null>(null)

  const fetchedLogKeysRef = useRef(new Set<string>())
  const entryCounterRef = useRef(0)
  const inspectSeqRef = useRef(0)
  const logsSeqRef = useRef(0)
  const activeLogsRequestIdRef = useRef<number | null>(null)
  const logsInFlightRef = useRef(false)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      inspectSeqRef.current += 1
      logsSeqRef.current += 1
      activeLogsRequestIdRef.current = null
      logsInFlightRef.current = false
    }
  }, [])

  const appendConsoleEntry = useCallback(
    (key: string, entry: Omit<ConsoleLogEntry, 'id' | 'timestamp'>) => {
      entryCounterRef.current += 1
      const nextEntry: ConsoleLogEntry = {
        ...entry,
        id: `${entryCounterRef.current}`,
        timestamp: Date.now()
      }
      setConsoleByKey((prev) => ({ ...prev, [key]: [...(prev[key] ?? []), nextEntry] }))
    },
    []
  )

  const refresh = useCallback(async (): Promise<DockerServicesSnapshot | null> => {
    const seq = ++inspectSeqRef.current
    setRefreshing(true)
    setInspectError(null)
    setRunConfigurations(readRunConfigurations(workspace.key))
    try {
      const next = await api.inspect({
        worktreeId: workspace.worktreeId,
        worktreePath: workspace.path
      })
      if (!mountedRef.current || seq !== inspectSeqRef.current) {
        return null
      }
      setSnapshot(next)
      setSelection((prev) => resolveDefaultSelection(next, prev))
      setRefreshing(false)
      return next
    } catch (error) {
      if (!mountedRef.current || seq !== inspectSeqRef.current) {
        return null
      }
      setInspectError(error instanceof Error ? error.message : String(error))
      setRefreshing(false)
      return null
    }
  }, [api, workspace.key, workspace.path, workspace.worktreeId])

  const fetchLogsForSelection = useCallback(
    async (
      targetSelection: ServicesTreeSelection,
      currentSnapshot: DockerServicesSnapshot | null,
      options?: { silent?: boolean }
    ) => {
      if (!currentSnapshot?.available) {
        return
      }
      const request = buildLogsRequestForSelection(workspace, currentSnapshot, targetSelection)
      if (!request) {
        return
      }
      const key = selectionToKey(targetSelection)
      const seq = ++logsSeqRef.current
      activeLogsRequestIdRef.current = seq
      logsInFlightRef.current = true
      fetchedLogKeysRef.current.add(key)
      if (!options?.silent) {
        setLogsLoading(true)
      }
      try {
        const result = await api.readLogs(request)
        if (!mountedRef.current || activeLogsRequestIdRef.current !== seq) {
          return
        }
        setLogsByKey((prev) => ({
          ...prev,
          [key]: {
            command: result.command,
            output: result.output,
            error: result.ok ? undefined : result.error
          }
        }))
      } catch (error) {
        if (!mountedRef.current || activeLogsRequestIdRef.current !== seq) {
          return
        }
        setLogsByKey((prev) => ({
          ...prev,
          [key]: {
            command: '',
            output: '',
            error: error instanceof Error ? error.message : String(error)
          }
        }))
      }
      if (activeLogsRequestIdRef.current === seq) {
        activeLogsRequestIdRef.current = null
        logsInFlightRef.current = false
        if (!options?.silent) {
          setLogsLoading(false)
        }
      }
    },
    [api, workspace]
  )

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    const onStorage = (): void => setRunConfigurations(readRunConfigurations(workspace.key))
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [workspace.key])

  useEffect(() => {
    logsSeqRef.current += 1
    activeLogsRequestIdRef.current = null
    logsInFlightRef.current = false
    setLogsLoading(false)
    const key = selectionToKey(selection)
    if (fetchedLogKeysRef.current.has(key) || !snapshot?.available) {
      return
    }
    const stack = findSelectedComposeStack(snapshot, selection)
    const container = findSelectedContainer(snapshot, selection)
    if ((stack && stack.runningCount > 0) || (container && container.state === 'running')) {
      void fetchLogsForSelection(selection, snapshot)
    }
  }, [fetchLogsForSelection, selection, snapshot])

  useDockerLiveLogsRefresh({
    activeTab,
    snapshot,
    selection,
    logsInFlightRef,
    fetchLogsForSelection
  })

  useEffect(() => {
    const onFocusStack = (event: Event): void => {
      const detail = readFocusStackDetail(event)
      if (!detail) {
        return
      }
      if (detail.workspaceKey && detail.workspaceKey !== workspace.key) {
        return
      }
      if (detail.worktreeId && detail.worktreeId !== workspace.worktreeId) {
        return
      }
      setActiveTab('console')
      void refresh().then((nextSnapshot) => {
        if (!mountedRef.current) {
          return
        }
        const stacks = nextSnapshot?.composeStacks ?? []
        const matched = stacks.find((stack) => matchesFocusTarget(stack, detail))
        const targetProject = matched?.project ?? detail.project
        if (!targetProject) {
          return
        }
        const targetSelection: ServicesTreeSelection = {
          kind: 'compose-stack',
          project: targetProject
        }
        const key = selectionToKey(targetSelection)
        setSelection(targetSelection)
        setExpandedIds((prev) => new Set([...prev, 'docker', `stack:${targetProject}`]))
        if (detail.command || detail.output) {
          appendConsoleEntry(key, { command: detail.command, output: detail.output ?? '' })
        }
        if (nextSnapshot && matched) {
          void fetchLogsForSelection(targetSelection, nextSnapshot)
        }
      })
    }

    window.addEventListener(DOCKER_SERVICES_FOCUS_STACK_EVENT, onFocusStack)
    return () => window.removeEventListener(DOCKER_SERVICES_FOCUS_STACK_EVENT, onFocusStack)
  }, [appendConsoleEntry, fetchLogsForSelection, refresh, workspace.key, workspace.worktreeId])

  const { handleComposeAction, handleContainerAction } = useDockerServicesActions({
    workspace,
    api,
    appendConsoleEntry,
    refresh,
    fetchLogsForSelection,
    setBusyKey,
    setActiveTab
  })

  const toggleExpand = useCallback((nodeId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(nodeId)) {
        next.delete(nodeId)
      } else {
        next.add(nodeId)
      }
      return next
    })
  }, [])

  const expandAll = useCallback(() => {
    setExpandedIds(buildAllExpandedNodeIds(snapshot, runConfigurations))
  }, [runConfigurations, snapshot])

  const collapseAll = useCallback(() => setExpandedIds(new Set()), [])

  const clearConsoleForKey = useCallback((key: string) => {
    setConsoleByKey((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
    setLogsByKey((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })
  }, [])

  return {
    snapshot,
    runConfigurations,
    selection,
    setSelection,
    expandedIds,
    activeTab,
    setActiveTab,
    refreshing,
    busyKey,
    logsLoading,
    consoleByKey,
    logsByKey,
    inspectError,
    refresh,
    fetchLogsForSelection,
    handleComposeAction,
    handleContainerAction,
    toggleExpand,
    expandAll,
    collapseAll,
    clearConsoleForKey
  }
}
