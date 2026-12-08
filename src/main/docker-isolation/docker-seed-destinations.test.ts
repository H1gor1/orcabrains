import { describe, expect, it } from 'vitest'
import type { DockerSeedSource } from '../../shared/docker-isolation/docker-isolation-contract'
import type { ResolvedIsolatedCompose } from './compose'
import { planSeedRestore } from './docker-seed-destinations'
import { isAnonymousSeedVolume } from './docker-seed-sources'
import type { VolumeSeedRecord } from './docker-volume-seeds'

const hash = 'a'.repeat(64)

function planInput(
  service: string,
  image: string,
  data: string,
  withOptional?: string
): ResolvedIsolatedCompose {
  return {
    cwd: '/demo',
    workspaceRoot: '/demo',
    project: 'demo-stack',
    workspaceProject: 'demo',
    manifest: 'database.yml',
    files: [],
    externalNetworks: [],
    subnets: {},
    model: {
      name: 'demo-stack',
      services: {
        [service]: {
          image,
          volumes: [
            { type: 'volume', source: 'data', target: data },
            ...(withOptional ? [{ type: 'volume', source: 'config', target: withOptional }] : [])
          ]
        }
      },
      volumes: { data: { name: 'demo_data' }, config: { name: 'demo_config' } }
    }
  }
}

const seed: VolumeSeedRecord = {
  id: 'seed',
  name: 'primary-docs-1',
  image: 'mongo:8',
  service: 'docs',
  createdAt: 0,
  generation: '11111111-1111-4111-8111-111111111111',
  mounts: [
    { target: '/data/db', volume: 'backup-data' },
    { target: '/data/configdb', volume: 'backup-config' }
  ]
}
const source: DockerSeedSource = {
  id: 'f'.repeat(64),
  name: seed.name,
  image: seed.image,
  service: seed.service,
  primary: true,
  running: true,
  mounts: [
    {
      name: 'primary-mongodata',
      target: '/data/db',
      anonymous: isAnonymousSeedVolume('primary-mongodata', {
        'com.docker.compose.project': 'primary'
      })
    },
    {
      name: hash,
      target: '/data/configdb',
      anonymous: isAnonymousSeedVolume(hash, { 'com.docker.volume.anonymous': '' })
    }
  ]
}
const selection = [{ id: seed.id }]

describe('Docker seed mount matching', () => {
  it('restores an existing MongoDB seed without an anonymous config mount on the destination', () => {
    const target = planInput('docs', seed.image, '/data/db')
    expect(() => planSeedRestore([seed], selection, target)).toThrow(
      'No matching named volume mounts'
    )
    const restore = planSeedRestore([seed], selection, target, [source])
    expect([...restore.keys()]).toEqual(['demo_data'])
    expect(restore.get('demo_data')?.source).toBe('backup-data')
  })

  it('copies an anonymous mount only when the destination declares it as a named volume', () => {
    const classified = {
      ...seed,
      mounts: seed.mounts.map((mount, index) => ({ ...mount, anonymous: index === 1 }))
    }
    const without = planSeedRestore(
      [classified],
      selection,
      planInput('docs', seed.image, '/data/db')
    )
    expect([...without.keys()]).toEqual(['demo_data'])
    const withNamedConfig = planSeedRestore(
      [classified],
      selection,
      planInput('docs', seed.image, '/data/db', '/data/configdb')
    )
    expect(withNamedConfig.get('demo_config')?.source).toBe('backup-config')
    expect(() =>
      planSeedRestore([classified], selection, planInput('docs', seed.image, '/different'))
    ).toThrow('No matching named volume mounts')
  })

  it('preserves labelled named volumes and skips an image-only PostgreSQL mount', () => {
    expect(isAnonymousSeedVolume(hash, null)).toBe(true)
    expect(isAnonymousSeedVolume(hash, { 'com.docker.compose.volume': 'data' })).toBe(false)
    const postgres = {
      ...seed,
      service: 'sql',
      image: 'postgres:18',
      mounts: [
        { target: '/var/lib/postgresql', volume: 'backup-data', anonymous: false },
        { target: '/var/lib/postgresql/data', volume: 'backup-config', anonymous: true }
      ]
    }
    const result = planSeedRestore(
      [postgres],
      selection,
      planInput('sql', postgres.image, '/var/lib/postgresql')
    )
    expect([...result.keys()]).toEqual(['demo_data'])
  })

  it('preserves the existing named-only behavior for a database image with an explicit data volume', () => {
    const record = {
      ...seed,
      service: 'warehouse',
      image: 'example.test/warehouse:1',
      mounts: [{ target: '/opt/db/data', volume: 'backup-data', anonymous: false }]
    }
    const result = planSeedRestore(
      [record],
      selection,
      planInput('warehouse', record.image, '/opt/db/data')
    )
    expect(result.get('demo_data')?.source).toBe('backup-data')
  })
})
