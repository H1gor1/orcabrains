import { useAppStore } from '@/store'
import type { AppState } from '@/store/types'
import { joinPath } from '@/lib/path'
import { getRendererAppPlatform } from '@/app-shell/platform/renderer-app-platform'
import { quotePosixShellUnlessPlain } from '../../../../shared/shell/launch/shell-argument-quoting'
import { quotePowerShellLiteral } from '../../../../shared/shell/launch/powershell-native-argument'
import { isWslUncPath } from '../../../../shared/file-access/wsl-paths'
import type { RunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'

export type DockerComposeStackInfo = {
  project: string
  name: string
  configFiles: string[]
  workingDir?: string
  runningCount: number
  totalCount: number
}

export type DockerServicesBridge = {
  inspect(req: { worktreeId: string; worktreePath: string }): Promise<{
    available: boolean
    composeStacks: DockerComposeStackInfo[]
  }>
  runAction(req: {
    kind: 'compose'
    worktreeId: string
    worktreePath: string
    action: 'up' | 'restart' | 'stop' | 'down'
    project: string
    configFiles: string[]
    workingDir?: string
  }): Promise<{
    ok: boolean
    command: string
    output: string
    exitCode: number | null
    error?: string
  }>
}

export function isLocalDesktopWorkspace(workspace: ServiceWorkspace): boolean {
  return !workspace.environmentId && !workspace.connectionId && !isWslUncPath(workspace.path)
}

export function getLocalDockerServicesBridge(
  workspace: ServiceWorkspace
): DockerServicesBridge | undefined {
  if (!isLocalDesktopWorkspace(workspace)) {
    return undefined
  }
  return window.api.dockerServices
}

export type ActiveEditorFile = {
  relativePath: string
  name: string
}

export type CurrentFileExecutionSpec = {
  kind: 'java' | 'node' | 'shell'
  command: string
  debuggable: boolean
  runtime?: 'java' | 'node'
}

export function isWindowsWorkspaceTarget(workspace: ServiceWorkspace): boolean {
  return !workspace.environmentId && !workspace.connectionId && getRendererAppPlatform() === 'win32'
}

function quoteShellArg(value: string, isWindows: boolean): string {
  if (isWindows) {
    return /^[a-zA-Z0-9_./:@\\-]+$/.test(value) ? value : quotePowerShellLiteral(value)
  }
  return quotePosixShellUnlessPlain(value)
}

function quoteShellExecutable(executable: string, isWindows: boolean): string {
  if (isWindows && !/^[a-zA-Z0-9_.-]+$/.test(executable)) {
    return `& ${quotePowerShellLiteral(executable)}`
  }
  return quoteShellArg(executable, isWindows)
}

export function buildRunShellCommand(
  executable: string,
  args: string[],
  isWindows: boolean,
  homeRelativeExecutable = false
): string {
  const program = homeRelativeExecutable
    ? isWindows
      ? `& (Join-Path $HOME ${quotePowerShellLiteral(executable)})`
      : `"$HOME"/${quotePosixShellUnlessPlain(executable)}`
    : quoteShellExecutable(executable, isWindows)
  return [program, ...args.map((arg) => quoteShellArg(arg, isWindows))].join(' ')
}

export function resolveConfigurationLaunchCommand(
  configuration: RunConfiguration,
  isWindows = false
): string {
  const explicit = configuration.command.trim()
  if (explicit) {
    return explicit
  }

  if (configuration.dockerCompose?.file.trim()) {
    const file = configuration.dockerCompose.file.trim()
    const parts = ['docker', 'compose', '-f', quoteShellArg(file, isWindows)]
    if (configuration.dockerCompose.project?.trim()) {
      parts.push('-p', quoteShellArg(configuration.dockerCompose.project.trim(), isWindows))
    }
    parts.push('up', '-d')
    if (configuration.dockerCompose.service?.trim()) {
      parts.push(quoteShellArg(configuration.dockerCompose.service.trim(), isWindows))
    }
    return parts.join(' ')
  }

  if (configuration.java) {
    const { java } = configuration
    const javaHome = java.javaHome?.trim()
    const exe = javaHome ? joinPath(javaHome, isWindows ? 'bin\\java.exe' : 'bin/java') : 'java'
    const parts = [quoteShellExecutable(exe, isWindows)]
    for (const vmArg of java.vmArgs) {
      if (vmArg.trim()) {
        parts.push(quoteShellArg(vmArg.trim(), isWindows))
      }
    }
    if (java.jar?.trim()) {
      parts.push('-jar', quoteShellArg(java.jar.trim(), isWindows))
    } else if (java.mainClass.trim()) {
      const classpath = java.classpath.map((entry) => entry.trim()).filter(Boolean)
      if (classpath.length > 0) {
        parts.push('-cp', quoteShellArg(classpath.join(isWindows ? ';' : ':'), isWindows))
      }
      parts.push(quoteShellArg(java.mainClass.trim(), isWindows))
    } else {
      return ''
    }
    for (const arg of java.args) {
      if (arg.trim()) {
        parts.push(quoteShellArg(arg.trim(), isWindows))
      }
    }
    return parts.join(' ')
  }

  if (configuration.node?.entry.trim()) {
    const parts = ['node', quoteShellArg(configuration.node.entry.trim(), isWindows)]
    for (const arg of configuration.node.args) {
      if (arg.trim()) {
        parts.push(quoteShellArg(arg.trim(), isWindows))
      }
    }
    return parts.join(' ')
  }

  return ''
}

export function selectActiveEditorFilePath(
  state: AppState,
  worktreeId: string | null
): string | null {
  if (!worktreeId) {
    return null
  }
  const activeGroupId = state.activeGroupIdByWorktree[worktreeId]
  const unifiedTabs = state.unifiedTabsByWorktree[worktreeId] ?? []
  const group = activeGroupId
    ? state.groupsByWorktree[worktreeId]?.find((entry) => entry.id === activeGroupId)
    : undefined
  const activeTab = group?.activeTabId
    ? unifiedTabs.find((tab) => tab.id === group.activeTabId)
    : undefined
  const activeEntityId =
    activeTab?.contentType === 'editor'
      ? activeTab.entityId
      : (state.activeFileIdByWorktree[worktreeId] ?? null)
  if (!activeEntityId) {
    return null
  }
  const openFile = state.openFiles.find((file) => file.id === activeEntityId)
  if (
    !openFile ||
    openFile.diffSource ||
    openFile.conflict ||
    openFile.isUntitled ||
    !openFile.relativePath
  ) {
    return null
  }
  return openFile.relativePath
}

export function buildActiveEditorFile(relativePath: string | null): ActiveEditorFile | null {
  if (!relativePath) {
    return null
  }
  const name = relativePath.split(/[\\/]/).at(-1) || relativePath
  return { relativePath, name }
}

export function resolveActiveEditorFile(worktreeId: string | null): ActiveEditorFile | null {
  return buildActiveEditorFile(selectActiveEditorFilePath(useAppStore.getState(), worktreeId))
}

export function getCurrentFileExecutionSpec(
  relativePath: string,
  isWindows = false
): CurrentFileExecutionSpec | null {
  const normalized = relativePath.trim()
  if (!normalized) {
    return null
  }
  if (/\.java$/i.test(normalized)) {
    return {
      kind: 'java',
      command: `java ${quoteShellArg(normalized, isWindows)}`,
      debuggable: true,
      runtime: 'java'
    }
  }
  if (/\.[cm]?[jt]s$/i.test(normalized)) {
    return {
      kind: 'node',
      command: `node ${quoteShellArg(normalized, isWindows)}`,
      debuggable: true,
      runtime: 'node'
    }
  }
  if (/\.sh$/i.test(normalized)) {
    return {
      kind: 'shell',
      command: `${isWindows ? 'bash' : 'sh'} ${quoteShellArg(normalized, isWindows)}`,
      debuggable: false
    }
  }
  return null
}

export function deriveComposeProjectName(
  workspacePath: string,
  directory: string,
  configuration: RunConfiguration
): string {
  const configured = configuration.dockerCompose?.project?.trim()
  if (configured) {
    return configured
  }
  const basePath = directory ? joinPath(workspacePath, directory) : workspacePath
  const segments = basePath.split(/[\\/]/).filter(Boolean)
  const folderName = segments.at(-1)
  return (folderName || configuration.name || 'compose').toLowerCase().replace(/[^a-z0-9_-]/g, '-')
}
