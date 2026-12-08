import { createServer } from 'node:http'
import { expect, it } from 'vitest'
import {
  actionPort,
  buildMongoUpdates,
  executeHttpAction,
  mongoActionUrl
} from './docker-profile-actions'
import { appendDatabaseEnv, buildDatabaseCompose } from './docker-profile-databases'
import { validateDockerProjectProfile } from './docker-profile-schema'

const profile = validateDockerProjectProfile({
  id: 'demo',
  name: 'Demo',
  version: 1,
  actions: [
    {
      id: 'reload',
      name: 'Reload',
      service: 'edge',
      target: 8000,
      kind: 'http',
      method: 'POST',
      path: '/refresh',
      body: 'a=b',
      headers: { 'content-type': 'text/plain' }
    },
    {
      id: 'sync',
      name: 'Sync',
      service: 'db',
      target: 27017,
      kind: 'mongoSet',
      source: 'app.json',
      key: 'links',
      database: 'demo',
      auth: { username: 'DB_USER', password: 'DB_PASS', database: 'admin' },
      updates: [
        { collection: 'settings', set: { 'links.{key}.url': '{value}' } },
        {
          collection: 'other',
          matchKey: 'entries.id',
          set: { 'entries.$.url': '{value}', 'entries.$.mode': 'keep' }
        }
      ],
      followUp: 'reload'
    }
  ],
  databases: {
    manifest: 'database.yml',
    externalNetwork: 'demo-network',
    choices: [
      {
        id: 'document',
        name: 'Document',
        group: 'documents',
        requiresGroup: 'sql',
        service: {
          name: 'doc',
          image: 'mongo:8',
          ports: [27017],
          volumes: [{ name: 'docdata-{sql}', target: '/data/db' }]
        }
      },
      {
        id: 'postgres',
        name: 'Postgres',
        group: 'sql',
        env: { SERVICE_DB: 'postgres' },
        service: {
          name: 'rel',
          image: 'postgres:18',
          ports: [5432],
          volumes: [{ name: 'rel-data', target: '/data' }]
        }
      },
      {
        id: 'alternate',
        name: 'Alternate',
        group: 'sql',
        service: { name: 'alt', image: 'postgres:17', ports: [5432], volumes: [] }
      }
    ]
  }
})

it('sends an HTTP action only to the selected loopback port and treats redirects as errors', async () => {
  const action = profile.actions?.[0]
  if (action?.kind !== 'http') {
    throw new Error('Missing test action')
  }
  const calls: string[] = []
  const server = createServer((request, response) => {
    const chunks: Buffer[] = []
    request.on('data', (chunk: Buffer) => chunks.push(chunk))
    request.on('end', () => {
      calls.push(
        [
          request.method,
          request.url,
          request.headers['content-type'],
          Buffer.concat(chunks).toString()
        ].join(' ')
      )
      if (request.url === '/redirect') {
        response.writeHead(302, { location: '/escaped' })
      } else {
        response.writeHead(204)
      }
      response.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Missing test HTTP address')
    }
    const binding = { service: 'edge', target: 8000, protocol: 'tcp', published: address.port }
    expect(actionPort(action, [binding])).toBe(address.port)
    expect(actionPort(action, [binding, binding])).toBeUndefined()
    expect(actionPort(action, [{ ...binding, protocol: 'udp' }])).toBeUndefined()
    await executeHttpAction(action, address.port)
    await expect(executeHttpAction({ ...action, path: '/redirect' }, address.port)).rejects.toThrow(
      '302'
    )
    expect(calls).toEqual(['POST /refresh text/plain a=b', 'POST /redirect text/plain a=b'])
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

it('rejects absolute actions, credential headers and unsafe Mongo operators at import', () => {
  const action = profile.actions?.[0]
  expect(() =>
    validateDockerProjectProfile({
      ...profile,
      actions: [{ ...action, path: '//example.test/redirect' }]
    })
  ).toThrow('actions')
  expect(() =>
    validateDockerProjectProfile({
      ...profile,
      actions: [{ ...action, headers: { Authorization: 'x' } }]
    })
  ).toThrow('actions')
  const mongo = profile.actions?.[1]
  expect(() =>
    validateDockerProjectProfile({
      ...profile,
      actions: [action, { ...mongo, updates: [{ collection: 'demo', set: { $where: 'hello' } }] }]
    })
  ).toThrow('actions')
})

it('expands route data into bounded, idempotent Mongo updates and avoids discovery beyond loopback', () => {
  const action = profile.actions?.[1]
  if (action?.kind !== 'mongoSet') {
    throw new Error('Missing test action')
  }
  const changes = buildMongoUpdates(action, { links: { portal: 'https://demo.test/portal' } })
  expect(changes).toEqual([
    {
      update: 'settings',
      maxTimeMS: 10_000,
      updates: [
        {
          q: {},
          u: { $set: { 'links.portal.url': 'https://demo.test/portal' } },
          multi: false,
          upsert: false
        }
      ]
    },
    {
      update: 'other',
      maxTimeMS: 10_000,
      updates: [
        {
          q: { 'entries.id': 'portal' },
          u: { $set: { 'entries.$.url': 'https://demo.test/portal', 'entries.$.mode': 'keep' } },
          multi: false,
          upsert: false
        }
      ]
    }
  ])
  expect(() =>
    buildMongoUpdates(action, { links: { 'new.$field': 'https://demo.test/' } })
  ).toThrow('invalid entry')
  const multiple = buildMongoUpdates(action, {
    links: { first: 'https://demo.test/one', second: 'https://demo.test/two' }
  })
  expect(multiple[0].updates).toEqual([
    {
      q: {},
      u: {
        $set: {
          'links.first.url': 'https://demo.test/one',
          'links.second.url': 'https://demo.test/two'
        }
      },
      multi: false,
      upsert: false
    }
  ])
  const url = new URL(mongoActionUrl(action, 42717, 'DB_USER=demo\nDB_PASS="hi%@there"\n'))
  expect(url.host).toBe('127.0.0.1:42717')
  expect(url.searchParams.get('directConnection')).toBe('true')
  expect(decodeURIComponent(url.password)).toBe('hi%@there')
})

it('builds an isolated database stack with one database per group and a paired volume', () => {
  const rule = profile.databases
  if (!rule) {
    throw new Error('Missing test databases')
  }
  expect(() => buildDatabaseCompose(rule, ['document'])).toThrow('from sql')
  expect(() => buildDatabaseCompose(rule, ['postgres', 'alternate'])).toThrow('each group')
  const stack = buildDatabaseCompose(rule, ['document', 'postgres'])
  expect(stack.model.networks?.default).toEqual({ name: 'demo-network', external: true })
  expect(stack.model.services.doc.volumes).toEqual([
    { source: 'docdata-postgres', target: '/data/db', type: 'volume' }
  ])
  expect(Object.keys(stack.model.volumes)).toEqual(['docdata-postgres', 'rel-data'])
  expect(appendDatabaseEnv('SERVICE_DB=old\n', stack.env)).toBe(
    'SERVICE_DB=old\nSERVICE_DB="postgres"\n'
  )
})
