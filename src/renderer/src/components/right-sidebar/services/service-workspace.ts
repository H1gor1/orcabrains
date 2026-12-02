import type { AppState } from '@/store/types'
import { joinPath } from '@/lib/path'
import { resolveWorktreeOperationRouteResult } from '@/lib/workspace/ownership/worktree-operation-route'
import { readRuntimeDirectory } from '@/runtime/files/reads/runtime-directory-read'
import { readRuntimeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { statRuntimePath } from '@/runtime/files/metadata/runtime-file-metadata-client'
import { parseExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { discoverProjectModules } from './discover-project-modules'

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

function fileContext(workspace: ServiceWorkspace): RuntimeFileOperationArgs {
  return {
    worktreeId: workspace.worktreeId,
    worktreePath: workspace.path,
    target: workspace.environmentId
      ? { kind: 'environment', environmentId: workspace.environmentId }
      : { kind: 'local' },
    connectionId: workspace.connectionId ?? undefined
  }
}

export function discoverWorkspaceModules(workspace: ServiceWorkspace, signal: AbortSignal) {
  const context = fileContext(workspace)
  return discoverProjectModules(
    {
      directory: (path) => readRuntimeDirectory(context, joinPath(workspace.path, path)),
      manifest: async (relativePath) => {
        const filePath = joinPath(workspace.path, relativePath)
        const info = await statRuntimePath(context, filePath)
        if (info.isDirectory || info.size > 256 * 1024) {
          throw new Error('Project manifest is too large')
        }
        const content = await readRuntimeFileContent({
          target: context.target,
          connectionId: context.connectionId,
          worktreeId: workspace.worktreeId,
          filePath,
          relativePath
        })
        return content.isBinary ? '' : content.content
      }
    },
    signal
  )
}

export function statRunDirectory(workspace: ServiceWorkspace, cwd: string) {
  return statRuntimePath(fileContext(workspace), cwd, undefined, { wakeWslDistro: true })
}
