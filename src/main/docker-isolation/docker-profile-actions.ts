import { request } from 'node:http'
import { parseEnv } from 'node:util'
import { z } from 'zod'
import type { DockerIsolationPort } from '../../shared/docker-isolation/docker-isolation-contract'
import { DOCKER_ISOLATION_BIND_IP } from './docker-isolation-resources'
import { readWorkspaceProfileFile } from './docker-profile-files'
import type { DockerProjectProfile } from './docker-profile-schema'

type Action = NonNullable<DockerProjectProfile['actions']>[number]
type MongoAction = Extract<Action, { kind: 'mongoSet' }>
type HttpAction = Extract<Action, { kind: 'http' }>

export function actionPort(
  action: Pick<Action, 'service' | 'target'>,
  ports: DockerIsolationPort[]
): number | undefined {
  const matches = ports.filter(
    (port) =>
      port.service === action.service && port.target === action.target && port.protocol === 'tcp'
  )
  return matches.length === 1 && matches[0].published > 0 && matches[0].published <= 65535
    ? matches[0].published
    : undefined
}

export function availableProfileActions(
  profile: DockerProjectProfile | undefined,
  ports: DockerIsolationPort[]
) {
  const actions = profile?.actions ?? []
  return actions.map((action) => ({
    id: action.id,
    name: action.name,
    available:
      !!actionPort(action, ports) &&
      (action.kind !== 'mongoSet' ||
        !action.followUp ||
        actions.some((next) => next.id === action.followUp && !!actionPort(next, ports)))
  }))
}

export async function executeHttpAction(action: HttpAction, port: number): Promise<void> {
  const body = action.body === undefined ? undefined : Buffer.from(action.body)
  return new Promise((resolve, reject) => {
    const call = request(
      {
        host: DOCKER_ISOLATION_BIND_IP,
        port,
        path: action.path,
        method: action.method,
        agent: false,
        signal: AbortSignal.timeout(15_000),
        headers: { ...action.headers, ...(body ? { 'content-length': body.length } : {}) }
      },
      (response) => {
        response.destroy()
        const code = response.statusCode ?? 0
        if (code >= 200 && code < 300) {
          resolve()
        } else {
          reject(new Error(`Isolated HTTP action returned status ${code}.`))
        }
      }
    )
    call.on('error', () =>
      reject(new Error('The isolated service did not respond to the HTTP action.'))
    )
    call.end(body)
  })
}

const mongoSource = z.lazy(() => z.record(z.string(), z.unknown()))
const sourceEntries = z.lazy(() => z.record(z.string(), z.string()))

export function buildMongoUpdates(action: MongoAction, config: unknown) {
  const source = mongoSource.safeParse(config)
  if (!source.success || !Object.hasOwn(source.data, action.key)) {
    throw new Error(`The action requires a configured ${action.key} map.`)
  }
  const routes = sourceEntries.safeParse(source.data[action.key])
  if (!routes.success) {
    throw new Error('The action source must contain a map of names to URLs.')
  }
  const entries = Object.entries(routes.data)
  if (entries.length === 0 || entries.length > 128) {
    throw new Error('The action requires between 1 and 128 entries.')
  }
  for (const [key, value] of entries) {
    const url = value.length <= 2048 && URL.parse(value)
    if (
      !/^[a-zA-Z0-9_-]{1,128}$/.test(key) ||
      !url ||
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password
    ) {
      throw new Error('The action source contains an invalid entry name or HTTP URL.')
    }
  }
  return action.updates.map(({ collection, matchKey, set }) => {
    const fields = Object.entries(set)
    const render = ([key, value]: [string, string]) =>
      fields.map(
        ([field, template]) =>
          [field.replaceAll('{key}', key), template.replaceAll('{value}', () => value)] as const
      )
    const changes = matchKey
      ? entries.map((entry) => ({ q: { [matchKey]: entry[0] }, fields: render(entry) }))
      : [{ q: {}, fields: entries.flatMap(render) }]
    return {
      update: collection,
      maxTimeMS: 10_000,
      updates: changes.map((change) => ({
        q: change.q,
        u: { $set: Object.fromEntries(change.fields) },
        multi: false,
        upsert: false
      }))
    }
  })
}

export function mongoActionUrl(action: MongoAction, port: number, env?: string): string {
  const url = new URL(`mongodb://${DOCKER_ISOLATION_BIND_IP}:${port}/${action.database}`)
  url.searchParams.set('directConnection', 'true')
  url.searchParams.set('serverSelectionTimeoutMS', '5000')
  if (action.auth) {
    const values = parseEnv(env ?? '')
    const username = values[action.auth.username]
    const password = values[action.auth.password]
    if (!username || !password) {
      throw new Error('The configured MongoDB credential variables are missing.')
    }
    url.username = encodeURIComponent(username)
    url.password = encodeURIComponent(password)
    url.searchParams.set('authSource', action.auth.database)
  }
  return url.href
}

export async function executeProfileAction(
  root: string,
  profile: DockerProjectProfile,
  id: string,
  ports: DockerIsolationPort[],
  env?: string
): Promise<void> {
  const action = profile.actions?.find((item) => item.id === id)
  const port = action && actionPort(action, ports)
  if (!action || !port) {
    throw new Error(
      'The action requires an unambiguous TCP port in the running isolated environment.'
    )
  }
  if (action.kind === 'http') {
    return executeHttpAction(action, port)
  }
  const next = profile.actions?.find((item) => item.id === action.followUp)
  const nextPort = next && actionPort(next, ports)
  if (action.followUp && (next?.kind !== 'http' || !nextPort)) {
    throw new Error('The follow-up HTTP action must be available before updating the database.')
  }
  const source = await readWorkspaceProfileFile(root, action.source)
  const updates = buildMongoUpdates(action, source ? JSON.parse(source) : undefined)
  const url = mongoActionUrl(action, port, env)
  const { executeInstalledMongoCommand } = await import('../database/database-process')
  let matched = 0
  for (const update of updates) {
    const result = await executeInstalledMongoCommand(url, JSON.stringify(update))
    const raw = result.rows[0]?.[0]
    const reply: { n?: number; writeErrors?: unknown[]; writeConcernError?: unknown } = raw
      ? JSON.parse(raw)
      : {}
    if (typeof reply.n !== 'number' || reply.writeErrors?.length || reply.writeConcernError) {
      throw new Error(
        'MongoDB rejected an isolated update. Earlier updates may already have applied.'
      )
    }
    matched += reply.n
  }
  if (!matched) {
    throw new Error('The isolated database has no matching documents to update.')
  }
  if (next?.kind === 'http' && nextPort) {
    await executeHttpAction(next, nextPort).catch(() => {
      throw new Error('Database updates applied, but the follow-up HTTP action failed.')
    })
  }
}
