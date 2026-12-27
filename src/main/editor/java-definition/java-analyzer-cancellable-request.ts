import { CancellationTokenSource, type MessageConnection } from 'vscode-jsonrpc'

/** Resolves null on abort, timeout or failure; never disposes the warm session. */
export async function sendCancellableJavaRequest<T>(
  connection: MessageConnection,
  method: string,
  params: unknown,
  signal: AbortSignal,
  timeoutMs: number
): Promise<T | null> {
  if (signal.aborted) {
    return null
  }
  const cts = new CancellationTokenSource()
  const aborted = Promise.withResolvers<null>()
  const onAbort = (): void => {
    cts.cancel()
    aborted.resolve(null)
  }
  signal.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => cts.cancel(), timeoutMs)
  try {
    // Servers may ignore cancellation, so an abort must not wait for their reply.
    return await Promise.race([
      connection.sendRequest<T>(method, params, cts.token),
      aborted.promise
    ])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', onAbort)
    cts.dispose()
  }
}
