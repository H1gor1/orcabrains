// @orca-isolated-worker: beginning relay quit changes process-wide state.
import { afterEach, expect, it, vi } from 'vitest'
import { beginProviderRelayQuit } from '../../../provider-relay/app-provider-relays'
import { chat, fakeCodex, launch, startThread } from './codex-shared-server-pool-fixture'

afterEach(() => vi.useRealTimers())

it.each(['turn/start', 'thread/resume'])(
  'recovers an unanswered %s even while another leased chat streams',
  async (method) => {
    vi.useFakeTimers()
    const { pool, servers } = fakeCodex()
    const a = chat()
    const b = chat()
    const connA = await pool.open(launch(), a.handlers, { sessionId: 'a', skillRoots: [] })
    const connB = await pool.open(launch(), b.handlers, { sessionId: 'b', skillRoots: [] })
    const threadA = await startThread(connA)
    const threadB = await startThread(connB)
    const threadId = method === 'turn/start' ? threadA : 'saved-thread'
    const pending = connA
      .request(method, { threadId, hang: true, holdOpen: true }, { timeoutMs: null })
      .catch((error: unknown) => error)

    await vi.advanceTimersByTimeAsync(119_999)
    servers[0]!.handlers.onNotification?.('item/agentMessage/delta', { threadId: threadB })
    expect(a.exits).toEqual([])
    await vi.advanceTimersByTimeAsync(1)

    expect(a.exits).toEqual([{ message: 'closed', expected: false }])
    expect(b.exits).toEqual([{ message: 'closed', expected: false }])
    expect(await pending).toBeInstanceOf(Error)
    const next = await pool.open(launch(), chat().handlers, { sessionId: 'a', skillRoots: [] })
    expect(next.pid).toBe(5001)
    await expect(next.request('thread/resume', { threadId })).resolves.toEqual({
      thread: { id: threadId }
    })
  }
)

it('leaves a silent shared server running during relay quit', async () => {
  vi.useFakeTimers()
  const { pool } = fakeCodex()
  const a = chat()
  const connA = await pool.open(launch(), a.handlers, { sessionId: 'a', skillRoots: [] })
  const threadId = await startThread(connA)
  void connA.request('turn/start', { threadId, hang: true }).catch(() => {})

  beginProviderRelayQuit()
  await vi.advanceTimersByTimeAsync(120_000)

  expect(a.exits).toEqual([])
  expect(connA.closed).toBe(false)
})
