import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { isWslUncPath } from '../../shared/file-access/wsl-paths'
import { isFolderRepo } from '../../shared/repository/repo-kind'
import { isFolderWorkspaceInstanceId, splitWorktreeIdForFilesystem } from '../../shared/worktree/id'
import { isDescendantOrEqualExact } from '../filesystem/local-file-io/filesystem-path-containment'
import { listWorktreeGraph } from '../git/worktrees/catalog/worktree-scan-cache'
import { getAllowedRoots } from '../ipc/filesystem/access/filesystem-allowed-roots'
import { hasRemoteFilesystemOwner } from '../ipc/filesystem/access/remote-filesystem-owner'
import {
  isFolderWorkspaceIdForRepo,
  getFolderWorkspaceRootId
} from '../ipc/worktrees/folder-workspace-model'
import { resolveRegisteredWorktreePath } from '../ipc/worktrees/removal/registered-worktree-roots-cache'
import type { Store } from '../persistence/loading-store/store'

async function resolveOptionalCanonicalPath(targetPath: string): Promise<string | null> {
  try {
    return resolve(await realpath(targetPath))
  } catch {
    return null
  }
}

export async function verifyRegisteredWorktreeIdentity(
  store: Store,
  worktreeId: string,
  canonicalTarget: string
): Promise<void> {
  const folderWorkspace = store.getFolderWorkspace?.(worktreeId)
  if (folderWorkspace) {
    if (hasRemoteFilesystemOwner(folderWorkspace)) {
      throw new Error('Docker Services require a local desktop workspace.')
    }
    const folderCanonical = await resolveOptionalCanonicalPath(folderWorkspace.folderPath)
    if (folderCanonical !== canonicalTarget) {
      throw new Error('Workspace identifier does not match the requested workspace path.')
    }
    return
  }

  const parsed = splitWorktreeIdForFilesystem(worktreeId)
  if (!parsed?.repoId || !parsed.worktreePath || !isAbsolute(parsed.worktreePath)) {
    throw new Error('Docker Services require a valid registered workspace identifier.')
  }
  if (isWslUncPath(parsed.worktreePath)) {
    throw new Error('Docker Services require a local desktop workspace.')
  }

  const matchingRepos = store
    .getRepos()
    .filter((repo) => repo.id === parsed.repoId && !hasRemoteFilesystemOwner(repo))
  if (matchingRepos.length === 0) {
    throw new Error('Docker Services require a registered repository or workspace identifier.')
  }

  const idPathCanonical = await resolveOptionalCanonicalPath(parsed.worktreePath)
  if (idPathCanonical !== canonicalTarget) {
    throw new Error('Workspace identifier does not match the requested workspace path.')
  }

  for (const repo of matchingRepos) {
    if (isFolderRepo(repo)) {
      if (!isFolderWorkspaceIdForRepo(repo, worktreeId)) {
        continue
      }
      const repoCanonical = await resolveOptionalCanonicalPath(repo.path)
      if (repoCanonical !== canonicalTarget) {
        continue
      }
      if (isFolderWorkspaceInstanceId(worktreeId)) {
        const meta = store.getWorktreeMeta(worktreeId)
        if (!meta || (meta.hostId && hasRemoteFilesystemOwner({ executionHostId: meta.hostId }))) {
          continue
        }
        return
      }
      if (worktreeId === getFolderWorkspaceRootId(repo)) {
        return
      }
      continue
    }

    if (isFolderWorkspaceInstanceId(worktreeId)) {
      continue
    }

    await resolveRegisteredWorktreePath(parsed.worktreePath, store)
    const repoCanonical = await resolveOptionalCanonicalPath(repo.path)
    if (repoCanonical === canonicalTarget) {
      return
    }
    const graph = await listWorktreeGraph(repo.path).catch(() => [])
    for (const worktree of graph) {
      if ((await resolveOptionalCanonicalPath(worktree.path)) === canonicalTarget) {
        return
      }
    }
  }

  throw new Error('Workspace identifier does not own the requested workspace path.')
}

export async function authorizeWorkspaceRoot(
  store: Store,
  worktreeId: string,
  worktreePath: string
): Promise<string> {
  if (!isAbsolute(worktreePath) || isWslUncPath(worktreePath)) {
    throw new Error('Docker Services require a local desktop workspace.')
  }
  const normalizedTarget = resolve(worktreePath)
  const allowedRoots = new Set<string>()
  for (const root of await getAllowedRoots(store)) {
    const normalizedRoot = resolve(root)
    allowedRoots.add(normalizedRoot)
    try {
      allowedRoots.add(resolve(await realpath(normalizedRoot)))
    } catch {
      // Ignore roots that do not exist yet.
    }
  }
  const inAllowedRoots = (candidate: string): boolean => {
    for (const root of allowedRoots) {
      if (isDescendantOrEqualExact(candidate, root)) {
        return true
      }
    }
    return false
  }

  let registered = false
  if (!inAllowedRoots(normalizedTarget)) {
    await resolveRegisteredWorktreePath(normalizedTarget, store)
    registered = true
  }

  const [stats, canonical] = await Promise.all([
    lstat(normalizedTarget),
    realpath(normalizedTarget).then((resolvedPath) => resolve(resolvedPath))
  ])
  if (!inAllowedRoots(canonical) && (!registered || stats.isSymbolicLink())) {
    throw new Error('Docker Services require an authorized local workspace.')
  }
  if (isWslUncPath(canonical)) {
    throw new Error('Docker Services require a local desktop workspace.')
  }

  await verifyRegisteredWorktreeIdentity(store, worktreeId, canonical)
  return canonical
}

const composeRootsCache = new WeakMap<Store, { expiresAt: number; roots: Promise<string[]> }>()

export function listLocalComposeWorkspaceRoots(store: Store, fresh = false): Promise<string[]> {
  const cached = composeRootsCache.get(store)
  if (!fresh && cached && cached.expiresAt > Date.now()) {
    return cached.roots
  }
  const roots = discoverLocalComposeWorkspaceRoots(store)
  composeRootsCache.set(store, { expiresAt: Date.now() + 15_000, roots })
  return roots
}

async function discoverLocalComposeWorkspaceRoots(store: Store): Promise<string[]> {
  const repos = store.getRepos().filter((repo) => !hasRemoteFilesystemOwner(repo))
  const roots = new Set<string>()
  const graphs = await Promise.all(
    repos
      .filter((repo) => !isFolderRepo(repo) && !isWslUncPath(repo.path))
      .map(async (repo) => listWorktreeGraph(repo.path).catch(() => []))
  )
  for (const path of [
    ...repos.map((repo) => repo.path),
    ...graphs.flatMap((graph) => graph.map((entry) => entry.path))
  ]) {
    if (!isAbsolute(path) || isWslUncPath(path)) {
      continue
    }
    const canonical = await resolveOptionalCanonicalPath(path)
    if (canonical) {
      roots.add(canonical)
    }
  }
  return [...roots]
}
