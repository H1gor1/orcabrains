import { useAppStore } from '@/store'
import { selectKnownWorktreeById } from '@/store/workspaces/selection/known-worktree-selection'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import { getRepoIdFromWorktreeId } from '../../../../shared/worktree/id'

export function getProjectRunIdentity(workspace: ServiceWorkspace) {
  const { worktreeId, path } = workspace
  const worktree = selectKnownWorktreeById(useAppStore.getState(), worktreeId)
  return {
    repoId: worktree?.projectId || getRepoIdFromWorktreeId(worktreeId),
    worktreeId,
    worktreeLabel: worktree?.displayName || path
  }
}
