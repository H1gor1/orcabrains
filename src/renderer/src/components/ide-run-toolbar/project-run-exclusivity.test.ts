import { describe, expect, it } from 'vitest'
import { createNonSecureContextUuid } from '../../../../shared/identifiers/non-secure-context-uuid'
import { beginProjectRun, useProjectRunExclusivityStore } from './project-run-exclusivity'

describe('project run exclusivity', () => {
  it('serializes competing worktree launches and transfers the lease after stopping the holder', async () => {
    const repoId = `repo-${createNonSecureContextUuid()}`
    let holderIsActive = true
    const releaseHolder = await beginProjectRun({
      repoId,
      worktreeId: 'worktree-a',
      worktreeLabel: 'A',
      runLabel: 'server',
      stop: () => {
        holderIsActive = false
      },
      isActive: () => holderIsActive
    })
    expect(releaseHolder).toBeTypeOf('function')

    const launch = () =>
      beginProjectRun({
        repoId,
        worktreeId: 'worktree-b',
        worktreeLabel: 'B',
        runLabel: 'tests',
        stop: () => {}
      })
    const pending = () => useProjectRunExclusivityStore.getState().pendingRequest
    const canceled = launch()
    await expect.poll(pending).toBeTruthy()
    useProjectRunExclusivityStore.getState().resolvePending(false)
    expect(await canceled).toBeNull()
    expect(holderIsActive).toBe(true)

    const request = launch()
    await expect.poll(pending).toBeTruthy()
    const competing = await beginProjectRun({
      repoId,
      worktreeId: 'worktree-c',
      worktreeLabel: 'C',
      runLabel: 'lint',
      stop: () => {}
    })
    expect(competing).toBeNull()

    useProjectRunExclusivityStore.getState().resolvePending(true)
    const releaseRequested = await request
    expect(holderIsActive).toBe(false)
    expect(releaseRequested).toBeTypeOf('function')
    releaseRequested?.()
    releaseHolder?.()
  })
})
