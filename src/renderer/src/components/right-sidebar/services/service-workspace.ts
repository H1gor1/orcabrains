import type { AppState } from '@/store/types'
import { joinPath } from '@/lib/path'
import { resolveWorktreeOperationRouteResult } from '@/lib/workspace/ownership/worktree-operation-route'
import { readRuntimeDirectory } from '@/runtime/files/reads/runtime-directory-read'
import { readRuntimeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { statRuntimePath } from '@/runtime/files/metadata/runtime-file-metadata-client'
import type { DirEntry } from '../../../../../shared/file-listing/directory-entry'
import { parseExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { discoverProjectModules, type ProjectModule } from './discover-project-modules'
import {
  discoverIntelliJModules,
  generateIntelliJMetadata,
  type IntelliJProjectModule
} from './workspace-intellij-metadata'

export type WorkspaceProjectModule = ProjectModule | IntelliJProjectModule

export type ServiceWorkspace = {
  key: string
  worktreeId: string
  path: string
  environmentId: string | null
  connectionId: string | null
}

export function resolveServiceWorkspace(
  state: AppState,
  worktreeId: string,
  path: string
): ServiceWorkspace | null {
  const resolution = resolveWorktreeOperationRouteResult(state, worktreeId)
  if (resolution.kind !== 'resolved') {
    return null
  }
  const { executionHostId, runtimeEnvironmentId } = resolution.route
  const host = parseExecutionHostId(executionHostId)
  if (!host && !runtimeEnvironmentId) {
    return null
  }
  return {
    key: JSON.stringify([worktreeId, executionHostId, runtimeEnvironmentId]),
    worktreeId,
    path,
    environmentId: runtimeEnvironmentId,
    connectionId: !runtimeEnvironmentId && host?.kind === 'ssh' ? host.targetId : null
  }
}

export function serviceWorkspaceFileContext(workspace: ServiceWorkspace) {
  return {
    worktreeId: workspace.worktreeId,
    worktreePath: workspace.path,
    target: workspace.environmentId
      ? { kind: 'environment', environmentId: workspace.environmentId }
      : { kind: 'local' },
    connectionId: workspace.connectionId ?? undefined
  } satisfies RuntimeFileOperationArgs
}

function workspaceModuleFiles(workspace: ServiceWorkspace, signal: AbortSignal) {
  const context = serviceWorkspaceFileContext(workspace)
  const listings = new Map<string, Promise<DirEntry[]>>()
  return {
    directory: (path: string) => {
      signal.throwIfAborted()
      let listing = listings.get(path)
      if (!listing) {
        listing = readRuntimeDirectory(context, joinPath(workspace.path, path), {
          followSymlinks: false
        })
        listings.set(path, listing)
      }
      return listing
    },
    manifest: async (relativePath: string) => {
      signal.throwIfAborted()
      const filePath = joinPath(workspace.path, relativePath)
      const info = await statRuntimePath(context, filePath)
      if (info.isDirectory || info.size > 256 * 1024) {
        throw new Error('Project manifest is too large')
      }
      signal.throwIfAborted()
      const content = await readRuntimeFileContent({
        target: context.target,
        connectionId: context.connectionId,
        worktreeId: workspace.worktreeId,
        filePath,
        relativePath
      })
      return content.isBinary ? '' : content.content
    }
  }
}

export function discoverWorkspaceMavenProjects(workspace: ServiceWorkspace, signal: AbortSignal) {
  return discoverProjectModules(workspaceModuleFiles(workspace, signal), signal, true)
}

export async function discoverWorkspaceModules(workspace: ServiceWorkspace, signal: AbortSignal) {
  const files = workspaceModuleFiles(workspace, signal)
  const [detected, intellij] = await Promise.all([
    discoverProjectModules(files, signal),
    discoverIntelliJModules(files, signal)
  ])
  const modules: WorkspaceProjectModule[] = [...detected.modules]
  const directories = new Set(modules.map((module) => module.directory))
  for (const module of intellij.modules) {
    if (!directories.has(module.directory)) {
      directories.add(module.directory)
      modules.push(module)
    }
  }
  return {
    modules,
    incomplete: detected.incomplete || intellij.incomplete,
    hasIntelliJMetadata: intellij.hasIntelliJMetadata
  }
}

export function exportWorkspaceIntelliJMetadata(
  workspace: ServiceWorkspace,
  modules: readonly WorkspaceProjectModule[]
) {
  return generateIntelliJMetadata(
    serviceWorkspaceFileContext(workspace),
    modules.filter((module) => module.kind !== 'IntelliJ')
  )
}

export function statRunDirectory(workspace: ServiceWorkspace, cwd: string) {
  return statRuntimePath(serviceWorkspaceFileContext(workspace), cwd, undefined, {
    wakeWslDistro: true
  })
}
