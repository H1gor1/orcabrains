import { create } from 'zustand'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'

export type ProjectRunHolder = {
  id: string
  repoId: string
  worktreeId: string
  worktreeLabel: string
  runLabel: string
  stop: () => void | Promise<void>
  isActive?: () => boolean | Promise<boolean>
}

export type PendingProjectRun = {
  repoId: string
  requestedWorktreeId: string
  requestedWorktreeLabel: string
  requestedRunLabel: string
  holderWorktreeLabels: string[]
  resolve: (accepted: boolean) => void
}

type ProjectRunExclusivityState = {
  pendingRequest: PendingProjectRun | null
  resolvePending: (accepted: boolean) => void
}

export const useProjectRunExclusivityStore = create<ProjectRunExclusivityState>((set, get) => ({
  pendingRequest: null,
  resolvePending: (accepted) => {
    const pending = get().pendingRequest
    if (!pending) {
      return
    }
    set({ pendingRequest: null })
    pending.resolve(accepted)
  }
}))

const holders = new Map<string, ProjectRunHolder>()
const acquiringRepos = new Set<string>()
let nextHolderId = 0

async function within<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error('Project run did not stop in time.')),
          timeoutMs
        )
      })
    ])
  } finally {
    if (timeout) {
      clearTimeout(timeout)
    }
  }
}

async function holderIsActive(holder: ProjectRunHolder): Promise<boolean> {
  if (!holder.isActive) {
    return true
  }
  try {
    return await within(Promise.resolve(holder.isActive()), 1_000)
  } catch {
    return true
  }
}

function releaseHolder(id: string): void {
  holders.delete(id)
}

export async function beginProjectRun(args: {
  repoId: string
  worktreeId: string
  worktreeLabel: string
  runLabel: string
  stop: () => void | Promise<void>
  isActive?: () => boolean | Promise<boolean>
  stopTimeoutMs?: number
}): Promise<(() => void) | null> {
  if (acquiringRepos.has(args.repoId)) {
    return null
  }
  acquiringRepos.add(args.repoId)

  try {
    const candidates = [...holders.values()].filter(
      (holder) => holder.repoId === args.repoId && holder.worktreeId !== args.worktreeId
    )
    const active = await Promise.all(candidates.map(holderIsActive))
    const conflicts = candidates.filter((holder, index) => {
      if (!active[index]) {
        releaseHolder(holder.id)
      }
      return holders.has(holder.id)
    })

    if (conflicts.length) {
      if (useProjectRunExclusivityStore.getState().pendingRequest) {
        return null
      }
      const accepted = await new Promise<boolean>((resolve) => {
        useProjectRunExclusivityStore.setState({
          pendingRequest: {
            repoId: args.repoId,
            requestedWorktreeId: args.worktreeId,
            requestedWorktreeLabel: args.worktreeLabel,
            requestedRunLabel: args.runLabel,
            holderWorktreeLabels: [...new Set(conflicts.map((holder) => holder.worktreeLabel))],
            resolve
          }
        })
      })
      if (!accepted) {
        return null
      }

      try {
        await within(
          Promise.all(
            conflicts
              .filter((holder) => holders.has(holder.id))
              .map((holder) => Promise.resolve(holder.stop()))
          ),
          args.stopTimeoutMs ?? 10_000
        )
      } catch {
        const message = translate(
          'ide.projectRun.stopFailed',
          'The active run could not be stopped.'
        )
        toast.error(message)
        throw new Error(message)
      }

      const deadline = Date.now() + (args.stopTimeoutMs ?? 10_000)
      while (Date.now() < deadline) {
        await Promise.all(
          conflicts
            .filter((holder) => holders.has(holder.id))
            .map(async (holder) => {
              if (!(await holderIsActive(holder))) {
                releaseHolder(holder.id)
              }
            })
        )
        if (conflicts.every((holder) => !holders.has(holder.id))) {
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
      if (conflicts.some((holder) => holders.has(holder.id))) {
        const message = translate(
          'ide.projectRun.stopTimeout',
          'The active run did not stop in time.'
        )
        toast.error(message)
        throw new Error(message)
      }
    }

    const id = `project-run-${++nextHolderId}`
    holders.set(id, { ...args, id })
    let released = false
    return () => {
      if (released) {
        return
      }
      released = true
      releaseHolder(id)
    }
  } finally {
    acquiringRepos.delete(args.repoId)
  }
}
