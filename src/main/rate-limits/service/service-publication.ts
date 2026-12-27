import type { RateLimitState } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { RateLimitServiceState } from './service-state'

export abstract class RateLimitServicePublication extends RateLimitServiceState {
  protected stateListeners = new Set<(state: RateLimitState) => void>()
  private publicationPending = false
  private publicationInFlight: Promise<void> | null = null
  protected publicationStopped = false
  private usageMutationRevision = 0
  private lastSwitchState: readonly unknown[] = []

  cachedAntigravityAccounts() {
    return this.antigravityAccounts
  }

  cachedUsageRevision(): number {
    return this.usageMutationRevision
  }

  onStateChange(listener: (state: RateLimitState) => void): () => void {
    this.stateListeners.add(listener)
    return () => {
      this.stateListeners.delete(listener)
    }
  }

  protected pushToRenderer(): void {
    const prev = this.lastSwitchState
    const next = [this.state, this.state.claude, this.state.codex, this.antigravityAccounts]
    // Advance on switchable slot changes or direct cache/roster pushes, not no-change updateState().
    if (
      !prev.length ||
      prev[0] === next[0] ||
      prev[1] !== next[1] ||
      prev[2] !== next[2] ||
      prev[3] !== next[3]
    ) {
      this.usageMutationRevision += 1
    }
    this.lastSwitchState = next
    if (this.publicationStopped) {
      return
    }
    this.publicationPending = true
    if (!this.publicationInFlight) {
      this.publicationInFlight = Promise.resolve().then(() => this.publishLatestState())
      void this.publicationInFlight.catch((error: unknown) =>
        console.warn('[rate-limits] Failed to publish usage state', error)
      )
    }
  }

  private async publishLatestState(): Promise<void> {
    try {
      while (this.publicationPending && !this.publicationStopped) {
        this.publicationPending = false
        if (!this.stateListeners.size && (!this.mainWindow || this.mainWindow.isDestroyed())) {
          continue
        }
        const claudeGeneration = this.claudeFetchGeneration
        const codexGeneration = this.codexFetchGeneration
        const antigravityGeneration = this.antigravityFetchGeneration
        let state: RateLimitState
        try {
          state = await this.getState()
        } catch (error) {
          if (this.publicationPending && !this.publicationStopped) {
            continue
          }
          throw error
        }
        // Usage-only updates can progress, but account switches invalidate snapshot attribution.
        if (
          this.publicationStopped ||
          claudeGeneration !== this.claudeFetchGeneration ||
          codexGeneration !== this.codexFetchGeneration ||
          antigravityGeneration !== this.antigravityFetchGeneration
        ) {
          continue
        }
        for (const listener of this.stateListeners) {
          try {
            listener(state)
          } catch {
            // One failing listener must not interrupt delivery.
          }
        }
        if (this.mainWindow && !this.mainWindow.isDestroyed()) {
          this.mainWindow.webContents.send('rateLimits:update', state)
        }
      }
    } finally {
      this.publicationInFlight = null
    }
  }
}
