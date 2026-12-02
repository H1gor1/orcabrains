import { create } from 'zustand'
import { joinPath } from '@/lib/path'
import type { RunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import {
  deriveComposeProjectName,
  getLocalDockerServicesBridge,
  isLocalDesktopWorkspace,
  type DockerComposeStackInfo
} from './run-configuration-launch-command'

function normalizePath(value: string): string {
  return value.replace(/\\/g, '/').replace(/\/+$/, '')
}

export function resolveComposeTargets(
  workspace: ServiceWorkspace,
  configuration: RunConfiguration,
  directory: string
): { cwd: string; configFilePath: string; project: string } {
  const composeFile = configuration.dockerCompose?.file.trim() ?? ''
  const cwd = joinPath(workspace.path, directory)
  const configFilePath = composeFile ? joinPath(cwd, composeFile) : cwd
  const project = deriveComposeProjectName(workspace.path, directory, configuration)
  return { cwd, configFilePath, project }
}

type DockerComposeStore = {
  stacksByWorkspace: Record<string, DockerComposeStackInfo[]>
  managedRunningByRunKey: Record<string, boolean>
  setWorkspaceStacks: (workspaceKey: string, stacks: DockerComposeStackInfo[]) => void
  setManagedRunning: (runKey: string, running: boolean) => void
}

export const EMPTY_COMPOSE_STACKS: DockerComposeStackInfo[] = []

export const useDockerComposeStore = create<DockerComposeStore>((set) => ({
  stacksByWorkspace: {},
  managedRunningByRunKey: {},
  setWorkspaceStacks: (workspaceKey, stacks) => {
    set((state) => ({
      stacksByWorkspace: { ...state.stacksByWorkspace, [workspaceKey]: stacks }
    }))
  },
  setManagedRunning: (runKey, running) => {
    set((state) => {
      if ((state.managedRunningByRunKey[runKey] ?? false) === running) {
        return state
      }
      return {
        managedRunningByRunKey: { ...state.managedRunningByRunKey, [runKey]: running }
      }
    })
  }
}))

export async function refreshWorkspaceComposeStacks(workspace: ServiceWorkspace): Promise<void> {
  if (!isLocalDesktopWorkspace(workspace)) {
    return
  }
  const bridge = getLocalDockerServicesBridge(workspace)
  if (!bridge) {
    return
  }
  try {
    const inspected = await bridge.inspect({
      worktreeId: workspace.worktreeId,
      worktreePath: workspace.path
    })
    useDockerComposeStore
      .getState()
      .setWorkspaceStacks(workspace.key, inspected.available ? inspected.composeStacks : [])
  } catch {
    // Ignore transient Docker daemon errors when refreshing toolbar state.
  }
}

export function isComposeConfigurationRunning(args: {
  workspace: ServiceWorkspace
  configuration: RunConfiguration
  stacks: DockerComposeStackInfo[]
  managedRunning: boolean
}): boolean {
  const { workspace, configuration, stacks, managedRunning } = args
  if (!configuration.dockerCompose?.file.trim()) {
    return false
  }
  const { configFilePath, project } = resolveComposeTargets(
    workspace,
    configuration,
    configuration.directory
  )
  const normalizedTargetFile = normalizePath(configFilePath)
  const matched = stacks.find(
    (stack) =>
      stack.project === project ||
      stack.configFiles.some((file) => normalizePath(file) === normalizedTargetFile)
  )
  if (matched) {
    return matched.runningCount > 0
  }
  return managedRunning
}
