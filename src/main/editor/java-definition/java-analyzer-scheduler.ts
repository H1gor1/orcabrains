export type JavaAnalyzerRequestPriority = 'definition' | 'outline' | 'hover'

type QueuedTask<T> = {
  priority: JavaAnalyzerRequestPriority
  requestId?: string
  run: (signal: AbortSignal) => Promise<T>
  fallback: T
  resolve: (value: T) => void
  reject: (error: unknown) => void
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
 */
export class JavaAnalyzerScheduler {
  private readonly definitions: QueuedTask<unknown>[] = []
  private pendingOutline: QueuedTask<unknown> | null = null
  private pendingHover: QueuedTask<unknown> | null = null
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
        this.pendingHover.resolve(this.pendingHover.fallback)
        this.pendingHover = null
      }
      if (this.active?.priority === 'hover') {
        this.active.controller.abort()
      }
    } else if (priority === 'outline') {
      if (this.pendingOutline) {
        this.pendingOutline.resolve(this.pendingOutline.fallback)
        this.pendingOutline = null
      }
      if (this.active?.priority === 'hover') {
        this.active.controller.abort()
      }
    } else if (priority === 'definition') {
      if (this.pendingHover) {
        this.pendingHover.resolve(this.pendingHover.fallback)
        this.pendingHover = null
      }
      if (this.active?.priority === 'hover') {
        this.active.controller.abort()
      }
    }

    return new Promise<T>((resolve, reject) => {
      const task: QueuedTask<T> = { priority, requestId, run, fallback, resolve, reject }
      if (priority === 'definition') {
        this.definitions.push(task as QueuedTask<unknown>)
      } else if (priority === 'outline') {
        this.pendingOutline = task as QueuedTask<unknown>
      } else {
        this.pendingHover = task as QueuedTask<unknown>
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
      dropped.resolve(dropped.fallback)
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
      const task = this.definitions.shift()!
      task.resolve(task.fallback)
    }
    if (this.pendingOutline) {
      const task = this.pendingOutline
      this.pendingOutline = null
      task.resolve(task.fallback)
    }
    if (this.pendingHover) {
      const task = this.pendingHover
      this.pendingHover = null
      task.resolve(task.fallback)
    }
  }

  private takeNext(): QueuedTask<unknown> | null {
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
    void Promise.resolve()
      .then(() => next.run(controller.signal))
      .then(
        (result) => next.resolve(result),
        (error) => {
          if (next.priority === 'definition') {
            next.reject(error)
          } else {
            next.resolve(next.fallback)
          }
        }
      )
      .finally(() => {
        if (this.active === current) {
          this.active = null
        }
        this.pump()
      })
  }
}
