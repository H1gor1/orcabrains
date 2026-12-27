import { getObservedAccountUsage } from '../../../shared/agent-usage/rate-limits/account-usage-observations'
import { resolve } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { ProviderRateLimits } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import { fetchInactiveClaudeAccountUsage } from '../providers/claude/claude-managed-account-usage'
import { fetchCodexRateLimits } from '../providers/codex/codex-fetcher'
import { RateLimitService } from './rate-limit-service'

// #56777: concurrent quota cuts must share the same bounded backup reads.
it.each([100, 1_000])(
  'coalesces cut-triggered reads with %i accounts and honors a held backup',
  async (size) => {
    const service = new RateLimitService()
    service.setProviderUsagePolicyResolver(() => 'disabled')
    service.setAccountUsageDeltasEnabled(() => true)
    const snapshots = vi.fn()
    const legacyDeltas = vi.fn()
    service.onStateChange(snapshots)
    service.onUsageChange((_updates, legacy) => legacy.forEach((delta) => legacyDeltas(delta)))
    const now = Date.now()
    const slot = (accountId: string) => ({ accountId, runtime: 'host' as const, wslDistro: null })
    const ids = Array.from({ length: size }, (_, index) => `backup-${size - index - 1}`)
    const first = ids[0]
    const readStarted = Promise.withResolvers<void>()
    const finishFirst = Promise.withResolvers<void>()
    service.setCodexHomePathResolver(() => ({
      kind: 'ready',
      codexHomePath: resolve('active'),
      readingAccount: slot('active')
    }))
    service.setInactiveCodexAccountsResolver(() =>
      ids.toReversed().map((id) => ({
        id,
        readingAccount: slot(id),
        resolveHome: () => ({
          kind: 'ready',
          managedHomePath: resolve(id),
          backendUsageOnly: true
        })
      }))
    )
    const reads = vi.mocked(fetchCodexRateLimits)
    reads.mockReset().mockImplementation(async (options) => {
      const account = options?.readingAccount
      if (account?.accountId === first) {
        readStarted.resolve()
        await finishFirst.promise
        return {
          provider: 'codex',
          session: null,
          weekly: null,
          updatedAt: now,
          error: 'rate limited',
          status: 'error',
          usageMetadata: { failureKind: 'rate-limited', retryAtMs: now + 60_000 }
        }
      }
      return {
        provider: 'codex',
        session: {
          usedPercent: 25,
          resetsAt: now + 120_000,
          windowMinutes: 300,
          resetDescription: null
        },
        weekly: null,
        updatedAt: now,
        error: null,
        status: 'ok',
        usageMetadata: { readingAccount: account }
      }
    })
    try {
      const current = () => true
      const read = service.refreshSwitchUsage('codex', ids, current)
      await readStarted.promise
      await Promise.all(ids.map(() => service.refreshSwitchUsage('codex', ids, current)))
      finishFirst.resolve()
      await read
      const count = (id: string) =>
        reads.mock.calls.filter(([options]) => options?.readingAccount?.accountId === id).length
      expect(count('active')).toBe(1)
      expect(count(first)).toBe(1)
      expect(count(ids[1])).toBe(1)
      expect(reads).toHaveBeenCalledTimes(3)
      expect(service.cachedAccountUsage('codex').size).toBe(0)
      expect(
        getObservedAccountUsage(service.cachedAccountUsage('codex', true), slot(ids[1]))?.status
      ).toBe('ok')
      await vi.waitFor(() =>
        expect(snapshots).toHaveBeenCalledWith(
          expect.objectContaining({
            rateLimits: expect.objectContaining({
              codex: expect.objectContaining({ status: 'ok' })
            })
          })
        )
      )
      snapshots.mockClear()
      await service.refreshSwitchUsage('codex', ids, current)
      await vi.waitFor(() =>
        expect(legacyDeltas).toHaveBeenCalledWith(expect.objectContaining({ accountId: ids[3] }))
      )
      expect(snapshots).not.toHaveBeenCalled()
      expect(count(first)).toBe(1)
      expect(count(ids[2]) + count(ids[3])).toBe(2)
    } finally {
      finishFirst.resolve()
      service.stop()
    }
  }
)

it('blocks automatic backup reads when the rate-limit service is stopped', async () => {
  const service = new RateLimitService()
  const reads = vi.mocked(fetchCodexRateLimits).mockClear()
  service.setInactiveCodexAccountsResolver(() => [
    {
      id: 'backup',
      readingAccount: { accountId: 'backup', runtime: 'host', wslDistro: null },
      resolveHome: () => ({
        kind: 'ready',
        managedHomePath: resolve('backup'),
        backendUsageOnly: true
      })
    }
  ])
  service.stop()
  await service.refreshSwitchUsage('codex', ['backup'], () => true)
  expect(reads).not.toHaveBeenCalled()
})

vi.mock('../providers/grok/grok-auth', () => ({
  readGrokAuthSession: () => ({ status: 'missing' })
}))
vi.mock('../providers/claude/claude-managed-account-usage', () => ({
  fetchInactiveClaudeAccountUsage: vi.fn()
}))
vi.mock('../providers/codex/codex-fetcher', () => ({ fetchCodexRateLimits: vi.fn() }))
vi.mock('../../minimax/minimax-cookie-store', () => ({
  hasMiniMaxSessionCookie: async () => false
}))
vi.mock('../../minimax/minimax-api-key-store', () => ({ hasMiniMaxApiKey: async () => false }))
vi.mock('../../zcode/zcode-plan-api-key-store', () => ({ hasZcodePlanApiKey: async () => false }))

// Guard the cancelled-roster scan from #53525.
it.each([100, 1000])(
  'stops cancelled inactive previews without rescanning a roster of %i',
  async (size) => {
    const service = new RateLimitService()
    let enabled = true
    service.setProviderUsagePolicyResolver(() => (enabled ? 'enabled' : 'disabled'))

    const claudeStarted = Promise.withResolvers<void>()
    const claudeReading = Promise.withResolvers<ProviderRateLimits>()
    vi.mocked(fetchInactiveClaudeAccountUsage).mockImplementationOnce(() => {
      claudeStarted.resolve()
      return claudeReading.promise
    })
    const claudeAccounts = Array.from({ length: size }, (_, index) => ({ id: String(index) }))
    const claudeRoster = vi.fn(() => claudeAccounts)
    service.setInactiveClaudeAccountsResolver(claudeRoster)

    const codexStarted = Promise.withResolvers<void>()
    const codexHome = Promise.withResolvers<{ kind: 'ready'; managedHomePath: string }>()
    const resolveHome = () => {
      codexStarted.resolve()
      return codexHome.promise
    }
    const codexAccounts = claudeAccounts.map(({ id }) => ({ id, resolveHome }))
    const codexRoster = vi.fn(() => codexAccounts)
    service.setInactiveCodexAccountsResolver(codexRoster)

    const pending = Promise.all([
      service.fetchInactiveClaudeAccountsOnOpen(),
      service.fetchInactiveCodexAccountsOnOpen()
    ])
    await Promise.all([claudeStarted.promise, codexStarted.promise])
    enabled = false
    service.reconcileProviderUsage()
    claudeRoster.mockClear()
    codexRoster.mockClear()
    vi.mocked(fetchCodexRateLimits).mockClear()
    claudeReading.resolve({
      provider: 'claude',
      session: null,
      weekly: null,
      updatedAt: 1,
      error: null,
      status: 'unavailable'
    })
    codexHome.resolve({ kind: 'ready', managedHomePath: '/unused' })
    await pending

    expect(claudeRoster).not.toHaveBeenCalled()
    expect(codexRoster).not.toHaveBeenCalled()
    expect(fetchCodexRateLimits).not.toHaveBeenCalled()
    expect(await service.getState()).toMatchObject({
      inactiveClaudeAccounts: [],
      inactiveCodexAccounts: []
    })
  }
)
