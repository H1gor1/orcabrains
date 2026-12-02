import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, relative, resolve } from 'node:path'
import {
  isRepoOnCatalogHost,
  LOCAL_EXECUTION_HOST_ID
} from '../../../shared/execution-host/execution-host'
import { isWslUncPath } from '../../../shared/file-access/wsl-paths'
import { resolveQualifiedFolderWorkspaceResult } from '../../../shared/folder-workspaces/folder-workspace-execution-host'
import { parseWorkspaceKey } from '../../../shared/workspace/identity/workspace-scope'
import {
  isFolderWorkspaceInstanceId,
  splitWorktreeIdForFilesystem
} from '../../../shared/worktree/id'
import { isDescendantOrEqualExact } from '../../filesystem/local-file-io/filesystem-path-containment'
import {
  isDeviceNamespacePath,
  isNetworkSharePath
} from '../../ipc/filesystem/access/automatic-load-path-text'
import { getAllowedRoots } from '../../ipc/filesystem/access/filesystem-allowed-roots'
import { resolveRegisteredWorktreePath } from '../../ipc/worktrees/removal/registered-worktree-roots-cache'
import type { Store } from '../../persistence/loading-store/store'

function isLocalDirectoryPath(path: string): boolean {
  return (
    isAbsolute(path) &&
    !isWslUncPath(path) &&
    !isDeviceNamespacePath(path) &&
    !isNetworkSharePath(path)
  )
}

async function resolveAllowedRoots(store: Store): Promise<string[]> {
  const roots = await getAllowedRoots(store)
  const resolved = new Set<string>()
  await Promise.all(
    roots.map(async (root) => {
      const normalized = resolve(root)
      resolved.add(normalized)
      try {
        resolved.add(resolve(await realpath(normalized)))
      } catch {
        // Ignore roots that do not exist yet.
      }
    })
  )
  return [...resolved]
}

async function resolveCanonicalAllowedDirectory(
  store: Store,
  targetPath: string,
  allowRegisteredNonSymlink = false
): Promise<string | null> {
  const normalizedTarget = resolve(targetPath)
  const allowedRoots = await resolveAllowedRoots(store)
  const inAllowedRoots = (candidate: string): boolean =>
    allowedRoots.some((root) => isDescendantOrEqualExact(candidate, root))

  if (!allowRegisteredNonSymlink && !inAllowedRoots(normalizedTarget)) {
    return null
  }
  try {
    const [stats, realTarget] = await Promise.all([
      lstat(normalizedTarget),
      realpath(normalizedTarget).then((resolvedPath) => resolve(resolvedPath))
    ])
    if (!isLocalDirectoryPath(realTarget)) {
      return null
    }
    if (inAllowedRoots(realTarget)) {
      return realTarget
    }
    return allowRegisteredNonSymlink && !stats.isSymbolicLink() ? realTarget : null
  } catch {
    return null
  }
}

export async function resolveJavaDefinitionWorkspace(
  store: Store,
  id: string
): Promise<string | null> {
  const scope = parseWorkspaceKey(id)
  if (scope?.type === 'folder') {
    const selection = resolveQualifiedFolderWorkspaceResult(
      {
        folderWorkspaces: store.getFolderWorkspaces(),
        projectGroups: store.getProjectGroups(),
        repos: store.getRepos()
      },
      scope.folderWorkspaceId,
      LOCAL_EXECUTION_HOST_ID
    )
    if (selection.kind !== 'selected') {
      return null
    }
    const path = selection.value.workspace.folderPath
    if (!isLocalDirectoryPath(path)) {
      return null
    }
    return resolveCanonicalAllowedDirectory(store, path)
  }

  const worktreeId = scope?.worktreeId ?? id
  const entry = splitWorktreeIdForFilesystem(worktreeId)
  const repo = entry && store.getRepoForHost(entry.repoId, LOCAL_EXECUTION_HOST_ID)
  if (!entry || !repo || !isRepoOnCatalogHost(repo) || !isLocalDirectoryPath(entry.worktreePath)) {
    return null
  }
  const path = entry.worktreePath
  if (isFolderWorkspaceInstanceId(worktreeId) && relative(repo.path, path) !== '') {
    return null
  }
  const registered = await resolveRegisteredWorktreePath(path, store)
  return resolveCanonicalAllowedDirectory(store, registered, true)
}
