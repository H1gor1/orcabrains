import { getRuntimePathBasename } from '../../../../shared/file-access/cross-platform-path'
import { sanitizeBranchSlug } from '../../../../shared/source-control/ai/naming/branch-name-from-work'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { offlineGitEnv } from '../../command-runner/git-environment/git-process-env'
import { resolveUniqueBranchName } from '../checkout/branch-rename'
import { type RemoveWorktreeOptions, gitExecOptions } from '../worktree-operation-options'

export async function preserveDetachedHeadBeforeWorktreeRemoval(
  repoPath: string,
  worktreePath: string,
  listedHead: string,
  options: RemoveWorktreeOptions
): Promise<string | undefined> {
  const env = offlineGitEnv()
  let head = listedHead
  if (!options.forbidAnyMarker) {
    // A teardown hook can advance HEAD. Reject parent-repo discovery if the marker disappeared.
    const { stdout } = await gitExecFileAsync(['rev-parse', '--show-prefix', 'HEAD'], {
      ...gitExecOptions(worktreePath, options),
      env
    }).catch((cause: unknown) => {
      throw new Error(`Could not read the detached commit in "${worktreePath}".`, { cause })
    })
    const [prefix, currentHead] = stdout.split(/\r?\n/)
    if (prefix !== '' || !currentHead) {
      throw new Error(`Could not read the detached commit in "${worktreePath}".`)
    }
    head = currentHead
  }
  const execOptions = { ...gitExecOptions(repoPath, options), env }
  try {
    // Other detached checkouts and internal refs can disappear during cleanup.
    const { stdout } = await gitExecFileAsync(
      ['rev-list', '--max-count=1', head, '--not', '--branches', '--remotes', '--tags'],
      execOptions
    )
    if (!stdout.trim()) {
      return undefined
    }
  } catch {
    // Incomplete history cannot prove that a durable ref holds these commits.
  }
  const folder = sanitizeBranchSlug(getRuntimePathBasename(worktreePath)).slice(0, 40)
  const baseName = `detached-${folder.replace(/-+$/, '') || 'workspace'}-${head.slice(0, 7)}`
  const branchName = await resolveUniqueBranchName(
    (argv) => gitExecFileAsync(argv, execOptions),
    baseName,
    (leaf) => leaf,
    ''
  )
  const message = `Could not save the workspace's detached commit ${head}. Create a branch at that commit before retrying deletion.`
  if (!branchName) {
    throw new Error(message)
  }
  try {
    await gitExecFileAsync(['update-ref', `refs/heads/${branchName}`, head, ''], execOptions)
  } catch (cause) {
    throw new Error(message, { cause })
  }
  return branchName
}
