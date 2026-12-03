import { useCallback, useRef } from 'react'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import type {
  DockerActionRequest,
  DockerServicesApi,
  DockerServicesSnapshot
} from '../../../../../shared/docker-services/docker-services-contract'
import {
  selectionToKey,
  type ConsoleLogEntry,
  type ServicesTreeSelection
} from './docker-services-tree'

type UseDockerServicesActionsParams = {
  workspace: ServiceWorkspace
  api: DockerServicesApi
  appendConsoleEntry: (key: string, entry: Omit<ConsoleLogEntry, 'id' | 'timestamp'>) => void
  refresh: () => Promise<DockerServicesSnapshot | null>
  fetchLogsForSelection: (
    targetSelection: ServicesTreeSelection,
    currentSnapshot: DockerServicesSnapshot | null,
    options?: { silent?: boolean }
  ) => Promise<void>
  setBusyKey: (key: string | null) => void
  setActiveTab: (tab: 'console' | 'dashboard') => void
  setSelection: (selection: ServicesTreeSelection) => void
}

type WorkspaceAction<T> = T extends DockerActionRequest
  ? Omit<T, 'worktreeId' | 'worktreePath'>
  : never
export type DockerWorkspaceAction = WorkspaceAction<DockerActionRequest>

export function useDockerServicesActions({
  workspace,
  api,
  appendConsoleEntry,
  refresh,
  fetchLogsForSelection,
  setBusyKey,
  setActiveTab,
  setSelection
}: UseDockerServicesActionsParams) {
  const pendingRef = useRef(false)

  return useCallback(
    async (
      request: DockerWorkspaceAction,
      target: ServicesTreeSelection,
      parentProject?: string,
      options?: { preserveSelection?: boolean }
    ) => {
      if (pendingRef.current) {
        return
      }
      pendingRef.current = true
      const key = selectionToKey(target)
      setBusyKey(key)
      if (!options?.preserveSelection) {
        setSelection(target)
        setActiveTab('console')
      }
      await Promise.resolve()
        .then(() =>
          api.runAction({
            ...request,
            worktreeId: workspace.worktreeId,
            worktreePath: workspace.path
          })
        )
        .then(async (result) => {
          const entry = {
            command: result.command,
            output: result.output,
            error: result.ok ? undefined : result.error
          }
          appendConsoleEntry(key, entry)
          if (parentProject) {
            appendConsoleEntry(
              selectionToKey({ kind: 'compose-stack', project: parentProject }),
              entry
            )
          }
          const nextSnapshot = await refresh()
          if (
            result.ok &&
            request.action !== 'down' &&
            request.action !== 'remove' &&
            nextSnapshot
          ) {
            await fetchLogsForSelection(target, nextSnapshot)
          }
        })
        .catch((error: unknown) => {
          appendConsoleEntry(key, {
            output: '',
            error: error instanceof Error ? error.message : String(error)
          })
        })
        .finally(() => {
          pendingRef.current = false
          setBusyKey(null)
        })
    },
    [
      api,
      appendConsoleEntry,
      fetchLogsForSelection,
      refresh,
      setActiveTab,
      setBusyKey,
      setSelection,
      workspace.path,
      workspace.worktreeId
    ]
  )
}
