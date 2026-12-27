import { lstat, rmdir } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { waitForPromiseWithSignal } from '../../../../shared/concurrency/abort-signal-reason'
import { removeTree } from '../../../../shared/file-write/windows-transient-lock-removal'
import {
  isMissingGitAdminEntry,
  readGitAdminFile
} from '../../../../shared/git/metadata/git-common-directory'
import {
  doesLinkedWorktreeAdminMatchPath,
  findLinkedWorktreeGitDirectory
} from '../../../../shared/git/worktrees/git-worktree-admin'
import { SUBMODULE_REMOVAL_REFUSAL } from '../../../../shared/worktree/removal/removal'
import { parseWslPath } from '../../../wsl/filesystem/unc-path-access'
import { getLocalWorktreePathAccess } from '../../../workspaces/removal/local-worktree-filesystem'
import { isWorktreePathMissing } from '../../../workspaces/removal/worktree-removal-safety'
import { translateWslOutputPath } from '../../command-runner/host-routing/wsl-path-translation'
import { listWorktreesStrict } from '../catalog/worktree-listing'
import { areWorktreePathsEqual } from '../catalog/worktree-path-comparison'
import { bumpWorktreeScanGeneration } from '../catalog/worktree-scan-cache'
import { invalidateSparseCheckoutState } from '../sparse-checkout/worktree-sparse-checkout-cache'
import type { GitWorktreeExecOptions } from '../worktree-operation-options'

export function buildWorktreeAdminOptions(repoPath: string, options: GitWorktreeExecOptions) {
  const wslRepo = parseWslPath(repoPath)
  const wslDistro = wslRepo?.distro ?? options.wslDistro
  return {
    wslRepo,
    adminOptions: {
      ...(options.wslDistro ? { wslDistro: options.wslDistro } : {}),
      ...(options.signal ? { signal: options.signal } : {}),
      ...(wslDistro
        ? {
            translateGuestPath: (linuxPath: string) =>
              translateWslOutputPath(linuxPath, repoPath, options)
          }
        : {})
    }
  }
}

export async function resolveLinkedWorktreeAdminDir(
  repoPath: string,
  worktreePath: string,
  options: GitWorktreeExecOptions
) {
  const { wslRepo, adminOptions } = buildWorktreeAdminOptions(repoPath, options)
  let adminDir = await findLinkedWorktreeGitDirectory(repoPath, worktreePath, adminOptions)
  // A direct cold-start call on a Windows-drive WSL repo may run before the distro's automount root is settled;
  // listing settles it via Git routing without importing a blocking helper here.
  if (!adminDir && !wslRepo && options.wslDistro && process.platform === 'win32') {
    const listed = await listWorktreesStrict(repoPath, options)
    if (!listed.some((row) => areWorktreePathsEqual(row.path, worktreePath))) {
      return { adminDir: null, adminOptions }
    }
    adminDir = await findLinkedWorktreeGitDirectory(repoPath, worktreePath, adminOptions)
  }
  return { adminDir, adminOptions }
}

async function assertWorktreeAdminUnlocked(adminDir: string, signal?: AbortSignal): Promise<void> {
  const lockedPath = join(adminDir, 'locked')
  try {
    await waitForPromiseWithSignal(lstat(lockedPath), signal)
  } catch (error) {
    if (isMissingGitAdminEntry(error)) {
      return
    }
    throw error
  }
  const reason = (await readGitAdminFile(lockedPath, signal).catch(() => null))?.trim()
  throw new Error(
    reason
      ? `cannot remove a locked working tree, lock reason: ${reason}`
      : 'cannot remove a locked working tree'
  )
}

async function assertWorktreeAdminHasNoSubmodules(
  adminDir: string,
  signal?: AbortSignal
): Promise<void> {
  try {
    await waitForPromiseWithSignal(lstat(join(adminDir, 'modules')), signal)
  } catch (error) {
    if (isMissingGitAdminEntry(error)) {
      return
    }
    throw error
  }
  throw new Error(SUBMODULE_REMOVAL_REFUSAL)
}

/** Unregisters one missing worktree by removing only its admin directory, never touching files at worktreePath. */
export async function removeMissingWorktreeRegistration(
  repoPath: string,
  worktreePath: string,
  options: GitWorktreeExecOptions & { refuseSubmodules?: boolean } = {}
): Promise<void> {
  const { adminDir, adminOptions } = await resolveLinkedWorktreeAdminDir(
    repoPath,
    worktreePath,
    options
  )
  if (adminDir) {
    await assertWorktreeAdminUnlocked(adminDir, options.signal)
    const access = getLocalWorktreePathAccess(options, worktreePath)
    if (!(await isWorktreePathMissing(worktreePath, access.statPath))) {
      throw new Error(`Worktree path appeared during deletion: ${worktreePath}. Retry deletion.`)
    }
    // Recheck backlink and lock after the async path probe so concurrent `worktree repair` or `lock` survives.
    if (!(await doesLinkedWorktreeAdminMatchPath(adminDir, worktreePath, adminOptions))) {
      throw new Error(
        `Worktree registration changed during deletion: ${worktreePath}. Retry deletion.`
      )
    }
    await assertWorktreeAdminUnlocked(adminDir, options.signal)
    if (options.refuseSubmodules) {
      // Submodule stores under the admin dir may hold the only copy of unpushed commits.
      await assertWorktreeAdminHasNoSubmodules(adminDir, options.signal)
    }
    await removeTree(adminDir, { signal: options.signal })
    await rmdir(dirname(adminDir)).catch(() => {})
    invalidateSparseCheckoutState(repoPath, worktreePath)
    bumpWorktreeScanGeneration(repoPath)
  }
  if (
    (await listWorktreesStrict(repoPath, options)).some((row) =>
      areWorktreePathsEqual(row.path, worktreePath)
    )
  ) {
    throw new Error(`Git still reports the worktree registration after cleanup: ${worktreePath}`)
  }
}
