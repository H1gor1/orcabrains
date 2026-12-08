import { setTimeout as delay } from 'node:timers/promises'
import type {
  DockerIsolationHealth,
  DockerIsolationIngress
} from '../../shared/docker-isolation/docker-isolation-contract'
import { readWorkspaceProfileFile } from './docker-profile-files'
import type { DockerHealthCheck } from './docker-profile-schema'

export async function resolveProfileHealthUrl(
  root: string,
  rule: DockerHealthCheck,
  ingress: DockerIsolationIngress[]
): Promise<URL | undefined> {
  const raw = await readWorkspaceProfileFile(root, rule.file)
  if (!raw) {
    return undefined
  }
  const config: Record<string, unknown> | null = JSON.parse(raw)
  const value = config?.[rule.urlField]
  const original = typeof value === 'string' ? URL.parse(value) : null
  if (!original || !['http:', 'https:'].includes(original.protocol)) {
    return undefined
  }
  const port = Number(original.port || (original.protocol === 'https:' ? 443 : 80))
  const endpoint = ingress.find(
    (item) => item.protocol === 'tcp' && item.target === port && item.url
  )
  if (!endpoint?.url) {
    return undefined
  }
  const url = new URL(endpoint.url)
  url.pathname = original.pathname
  url.search = original.search
  return url
}

async function readHealthValue(
  url: URL,
  rule: DockerHealthCheck,
  signal: AbortSignal
): Promise<boolean> {
  const response = await fetch(url, { signal, redirect: 'error' })
  const reader = response.body?.getReader()
  if (!reader) {
    return false
  }
  try {
    if (!response.ok) {
      return false
    }
    const chunks: Uint8Array[] = []
    let bytes = 0
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) {
        break
      }
      bytes += chunk.value.byteLength
      if (bytes > 64 * 1024) {
        return false
      }
      chunks.push(chunk.value)
    }
    const json: Record<string, unknown> | null = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return json?.[rule.statusField] === rule.equals
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

export async function waitForProfileHealth(
  url: URL,
  rule: DockerHealthCheck,
  cancellation: AbortSignal
): Promise<'up' | 'timeout' | 'cancelled'> {
  const signal = AbortSignal.any([cancellation, AbortSignal.timeout(rule.timeoutMs)])
  while (!signal.aborted) {
    const started = Date.now()
    try {
      if (
        await readHealthValue(
          url,
          rule,
          AbortSignal.any([signal, AbortSignal.timeout(rule.intervalMs)])
        )
      ) {
        return 'up'
      }
    } catch {
      // The service can be unreachable while the stack starts.
    }
    await delay(Math.max(0, rule.intervalMs - (Date.now() - started)), undefined, {
      signal,
      ref: false
    }).catch(() => undefined)
  }
  return cancellation.aborted ? 'cancelled' : 'timeout'
}

type HealthMonitor = { key: string; state: DockerIsolationHealth; controller: AbortController }
const monitors = new Map<string, HealthMonitor>()

export function resetProfileHealth(workspace: string): void {
  monitors.get(workspace)?.controller.abort()
  monitors.delete(workspace)
}

export async function readProfileHealth(
  workspace: string,
  root: string,
  ingress: DockerIsolationIngress[],
  rule?: DockerHealthCheck
): Promise<DockerIsolationHealth | undefined> {
  if (!rule) {
    resetProfileHealth(workspace)
    return undefined
  }
  const url = await resolveProfileHealthUrl(root, rule, ingress).catch(() => undefined)
  if (!url) {
    resetProfileHealth(workspace)
    return 'unavailable'
  }
  const key = JSON.stringify([url.href, rule])
  const previous = monitors.get(workspace)
  if (previous?.key === key) {
    return previous.state
  }
  resetProfileHealth(workspace)
  const monitor: HealthMonitor = { key, state: 'checking', controller: new AbortController() }
  monitors.set(workspace, monitor)
  void waitForProfileHealth(url, rule, monitor.controller.signal).then((state) => {
    if (state !== 'cancelled') {
      monitor.state = state
    }
  })
  return monitor.state
}
