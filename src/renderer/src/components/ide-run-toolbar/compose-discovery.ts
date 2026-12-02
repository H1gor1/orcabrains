import { readRuntimeDirectory } from '@/runtime/files/reads/runtime-directory-read'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import { workspaceRelativeDirectory } from '@/components/right-sidebar/services/project-manifests'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import { getLocalDockerServicesBridge } from './run-configuration-launch-command'

export type DetectedComposeFile = {
  file: string
  project?: string
  name: string
}

const COMPOSE_FILE_PATTERN = /^(?:docker-)?compose(?:\.[a-z0-9_.-]+)?\.ya?ml$/i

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

function relativeToWorkspace(workspacePath: string, filePath: string): string | null {
  const normalizedRoot = workspacePath.replace(/\\/g, '/').replace(/\/+$/, '')
  const normalizedFile = filePath.replace(/\\/g, '/')
  if (!normalizedFile.startsWith(`${normalizedRoot}/`)) {
    return null
  }
  const rel = normalizedFile.slice(normalizedRoot.length + 1)
  if (!rel) {
    return null
  }
  const validated = workspaceRelativeDirectory(rel)
  return validated && validated.length > 0 ? validated : null
}

export async function discoverWorkspaceComposeFiles(
  workspace: ServiceWorkspace,
  signal: AbortSignal
): Promise<DetectedComposeFile[]> {
  const results = new Map<string, DetectedComposeFile>()
  const dockerServices = getLocalDockerServicesBridge(workspace)
  if (dockerServices) {
    try {
      const inspected = await dockerServices.inspect({
        worktreeId: workspace.worktreeId,
        worktreePath: workspace.path
      })
      if (signal.aborted) {
        return []
      }
      for (const stack of inspected.composeStacks) {
        for (const configFile of stack.configFiles) {
          const rel = relativeToWorkspace(workspace.path, configFile)
          if (!rel) {
            continue
          }
          results.set(rel, {
            file: rel,
            project: stack.project,
            name: `${rel}: ${stack.name || stack.project}`
          })
        }
      }
    } catch {
      // Ignore Docker daemon errors and fall back to scanning root manifests.
    }
  }

  try {
    const entries = await readRuntimeDirectory(fileContext(workspace), workspace.path)
    if (signal.aborted) {
      return []
    }
    for (const entry of entries) {
      if (!entry.isDirectory && !entry.isSymlink && COMPOSE_FILE_PATTERN.test(entry.name)) {
        if (!results.has(entry.name)) {
          results.set(entry.name, {
            file: entry.name,
            name: `${entry.name}: Compose Deployment`
          })
        }
      }
    }
  } catch {
    // Ignore directory read errors.
  }

  return Array.from(results.values()).sort((a, b) => a.file.localeCompare(b.file))
}
