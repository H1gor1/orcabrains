import { useCallback } from 'react'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import type {
  DockerComposeAction,
  DockerComposeStack,
  DockerContainerAction,
  DockerContainerInfo,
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
}

export function useDockerServicesActions({
  workspace,
  api,
  appendConsoleEntry,
  refresh,
  fetchLogsForSelection,
  setBusyKey,
  setActiveTab
}: UseDockerServicesActionsParams) {
  const handleComposeAction = useCallback(
    async (stack: DockerComposeStack, action: DockerComposeAction) => {
      const target: ServicesTreeSelection = { kind: 'compose-stack', project: stack.project }
      const key = selectionToKey(target)
      setBusyKey(key)
      setActiveTab('console')
      try {
        const result = await api.runAction({
          kind: 'compose',
          worktreeId: workspace.worktreeId,
          worktreePath: workspace.path,
          action,
          project: stack.project,
          configFiles: stack.configFiles,
          workingDir: stack.workingDir
        })
        appendConsoleEntry(key, {
          command: result.command,
          output: result.output,
          error: result.ok ? undefined : result.error
        })
        const nextSnapshot = await refresh()
        if (result.ok && action !== 'down' && nextSnapshot) {
          await fetchLogsForSelection(target, nextSnapshot)
        }
      } catch (error) {
        appendConsoleEntry(key, {
          output: '',
          error: error instanceof Error ? error.message : String(error)
        })
      }
      setBusyKey(null)
    },
    [
      api,
      appendConsoleEntry,
      fetchLogsForSelection,
      refresh,
      setActiveTab,
      setBusyKey,
      workspace.path,
      workspace.worktreeId
    ]
  )

  const handleContainerAction = useCallback(
    async (container: DockerContainerInfo, action: DockerContainerAction) => {
      const target: ServicesTreeSelection = { kind: 'container', containerId: container.id }
      const key = selectionToKey(target)
      setBusyKey(key)
      try {
        const result = await api.runAction({
          kind: 'container',
          worktreeId: workspace.worktreeId,
          worktreePath: workspace.path,
          action,
          containerId: container.id
        })
        appendConsoleEntry(key, {
          command: result.command,
          output: result.output,
          error: result.ok ? undefined : result.error
        })
        if (container.composeProject) {
          appendConsoleEntry(`compose:${container.composeProject}`, {
            command: result.command,
            output: result.output,
            error: result.ok ? undefined : result.error
          })
        }
        const nextSnapshot = await refresh()
        if (result.ok && action !== 'remove' && nextSnapshot) {
          await fetchLogsForSelection(target, nextSnapshot)
        }
      } catch (error) {
        appendConsoleEntry(key, {
          output: '',
          error: error instanceof Error ? error.message : String(error)
        })
      }
      setBusyKey(null)
    },
    [
      api,
      appendConsoleEntry,
      fetchLogsForSelection,
      refresh,
      setBusyKey,
      workspace.path,
      workspace.worktreeId
    ]
  )

  return { handleComposeAction, handleContainerAction }
}
