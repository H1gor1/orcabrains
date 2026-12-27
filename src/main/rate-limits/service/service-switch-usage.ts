import { indexAccountUsageObservations } from '../../../shared/agent-usage/rate-limits/account-usage-observations'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { RateLimitServiceAccountRefresh } from './service-account-refresh'

export abstract class RateLimitServiceSwitchUsage extends RateLimitServiceAccountRefresh {
  private readonly switchUsageInFlight = new Set<'claude' | 'codex' | 'antigravity'>()

  /** Account recovery uses only attributed data already in memory. */
  cachedAccountUsage(provider: 'claude' | 'codex', forSwitch = false) {
    if (!forSwitch && !this.isProviderUsageEnabled(provider)) {
      return indexAccountUsageObservations<ProviderRateLimits>(null, [])
    }
    const inactive = provider === 'claude' ? this.inactiveClaudeCache : this.inactiveCodexCache
    return indexAccountUsageObservations(
      this.usageReading(provider),
      [...inactive].map(([accountId, rateLimits]) => ({ accountId, rateLimits }))
    )
  }

  /** Unselected accounts on the selected login's home (System default, legacy accounts) reuse its reading. */
  protected claudeReadsByHome(): Map<string, Promise<ProviderRateLimits>> {
    const active = this.state.claude
    const home = this.usageReadingAccounts.claude?.home
    // Why idle only: a running refresh keeps the old reading in state until it lands.
    const settled = active?.status === 'ok' || active?.status === 'error'
    return new Map(!this.isFetching && home && settled ? [[home, Promise.resolve(active)]] : [])
  }

  async refreshSwitchUsage(
    provider: 'claude' | 'codex' | 'antigravity',
    ids: readonly string[],
    isCurrent: () => boolean,
    signal?: AbortSignal
  ): Promise<void> {
    const fetchTarget = () => this[`${provider}FetchTarget` as const]
    const target = fetchTarget()
    const current = () =>
      !this.publicationStopped && !signal?.aborted && isCurrent() && fetchTarget() === target
    if (target.runtime !== 'host' || this.switchUsageInFlight.has(provider) || !current()) {
      return
    }
    this.switchUsageInFlight.add(provider)
    try {
      if (provider === 'antigravity') {
        await this.fetchAntigravityOnly()
      } else {
        this.requestUsageReading(provider, { notWithinMs: 10_000 })
        const request = { ids, isCurrent: current, signal }
        await (provider === 'claude'
          ? this.fetchInactiveClaudeAccountsOnOpen(false, request)
          : this.fetchInactiveCodexAccountsOnOpen(request))
      }
    } finally {
      this.switchUsageInFlight.delete(provider)
    }
  }
}
