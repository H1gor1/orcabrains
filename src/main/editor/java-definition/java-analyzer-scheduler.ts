export type JavaAnalyzerRequestPriority = 'definition' | 'outline' | 'hover'

type QueuedTask = {
  priority: JavaAnalyzerRequestPriority
  requestId?: string
  execute: (signal: AbortSignal) => Promise<void>
  cancel: () => void
}

type ActiveTask = {
  priority: JavaAnalyzerRequestPriority
  requestId?: string
  controller: AbortController
}

/**
 * Serializes LSP work per analyzer session with strict priority:
 * definition > outline > hover. Hovers are single-flight, dropped while
 * definitions are queued/running, and cancelled immediately when a definition arrives.
 * A running outline also yields to a definition, then runs again.
 */
export class JavaAnalyzerScheduler {
  private readonly definitions: QueuedTask[] = []
  private pendingOutline: QueuedTask | null = null
  private pendingHover: QueuedTask | null = null
  private active: ActiveTask | null = null
  private disposed = false

  enqueue<T>(
    priority: JavaAnalyzerRequestPriority,
    run: (signal: AbortSignal) => Promise<T>,
    fallback: T,
    requestId?: string
  ): Promise<T> {
    if (this.disposed) {
      return Promise.resolve(fallback)
    }

    if (priority === 'hover') {
      // Never queue hover behind or alongside an active/pending definition lookup.
      if (this.definitions.length > 0 || this.active?.priority === 'definition') {
        return Promise.resolve(fallback)
      }
      if (this.pendingHover) {
        this.pendingHover.cancel()
        this.pendingHover = null
      }
      if (this.active?.priority === 'hover') {
        this.active.controller.abort()
      }
    } else if (priority === 'outline') {
      if (this.pendingOutline) {
        this.pendingOutline.cancel()
        this.pendingOutline = null
      }
      if (this.active?.priority === 'hover') {
        this.active.controller.abort()
      }
    } else if (priority === 'definition') {
      if (this.pendingHover) {
        this.pendingHover.cancel()
        this.pendingHover = null
      }
      if (this.active && this.active.priority !== 'definition') {
        this.active.controller.abort()
      }
    }

    return new Promise<T>((resolve, reject) => {
      const task: QueuedTask = {
        priority,
        requestId,
        cancel: () => resolve(fallback),
        execute: async (signal) => {
          try {
            const result = await run(signal)
            if (!this.requeuePreemptedOutline(task, signal)) {
              resolve(result)
            }
          } catch (error) {
            if (priority === 'definition') {
              reject(error)
            } else if (!this.requeuePreemptedOutline(task, signal)) {
              resolve(fallback)
            }
          }
        }
      }
      if (priority === 'definition') {
        this.definitions.push(task)
      } else if (priority === 'outline') {
        this.pendingOutline = task
      } else {
        this.pendingHover = task
      }
      this.pump()
    })
  }

  cancelHover(requestId?: string): void {
    if (
      this.pendingHover &&
      (requestId === undefined || this.pendingHover.requestId === requestId)
    ) {
      const dropped = this.pendingHover
      this.pendingHover = null
      dropped.cancel()
    }
    if (
      this.active?.priority === 'hover' &&
      (requestId === undefined || this.active.requestId === requestId)
    ) {
      this.active.controller.abort()
    }
  }

  dispose(): void {
    if (this.disposed) {
      return
    }
    this.disposed = true
    this.active?.controller.abort()
    while (this.definitions.length > 0) {
      this.definitions.shift()!.cancel()
    }
    if (this.pendingOutline) {
      const task = this.pendingOutline
      this.pendingOutline = null
      task.cancel()
    }
    if (this.pendingHover) {
      const task = this.pendingHover
      this.pendingHover = null
      task.cancel()
    }
  }

  private requeuePreemptedOutline(task: QueuedTask, signal: AbortSignal): boolean {
    if (task.priority !== 'outline' || !signal.aborted || this.disposed || this.pendingOutline) {
      return false
    }
    this.pendingOutline = task
    return true
  }

  private takeNext(): QueuedTask | null {
    if (this.definitions.length > 0) {
      return this.definitions.shift()!
    }
    if (this.pendingOutline) {
      const task = this.pendingOutline
      this.pendingOutline = null
      return task
    }
    if (this.pendingHover) {
      const task = this.pendingHover
      this.pendingHover = null
      return task
    }
    return null
  }

  private pump(): void {
    if (this.active || this.disposed) {
      return
    }
    const next = this.takeNext()
    if (!next) {
      return
    }
    const controller = new AbortController()
    const current: ActiveTask = {
      priority: next.priority,
      requestId: next.requestId,
      controller
    }
    this.active = current
    void next.execute(controller.signal).finally(() => {
      if (this.active === current) {
        this.active = null
      }
      this.pump()
    })
  }
}
