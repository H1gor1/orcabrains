import { mkdtemp, realpath, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { expect, it } from 'vitest'
import { saveDatabaseSelection } from './docker-profile-databases'
import { readComposeProfileInputs, renderEffectiveEnv } from './docker-profile-compose'
import { validateDockerProjectProfile } from './docker-profile-schema'
import { workspaceManifests } from './docker-workspace-manifests'

const profile = validateDockerProjectProfile({
  id: 'demo',
  name: 'Demo stack',
  version: 1,
  manifests: { aliases: { 'database.yml': ['.generated-database.yml'] } },
  env: {
    sources: ['defaults.env', 'runtime.env'],
    composeFile: 'runtime.env',
    ingress: { PUBLIC_ADDRESS: '{entryIp}' }
  },
  databases: {
    manifest: 'database.yml',
    choices: [
      {
        id: 'postgres',
        name: 'PostgreSQL',
        group: 'relational',
        env: {
          DATABASE_HOST: 'postgresql',
          DATABASE_URL: 'jdbc:postgresql://postgresql:5432/demo'
        },
        service: { name: 'postgresql', image: 'postgres:18', ports: [5432], volumes: [] }
      },
      {
        id: 'alternate',
        name: 'Alternate',
        group: 'relational',
        env: { DATABASE_HOST: 'alternate' },
        service: { name: 'alternate', image: 'postgres:17', ports: [5432], volumes: [] }
      },
      {
        id: 'catalog',
        name: 'Document store',
        group: 'documents',
        requiresGroup: 'relational',
        env: { CATALOG_HOST: 'catalog' },
        service: { name: 'catalog', image: 'mongo:8', ports: [27017], volumes: [] }
      }
    ]
  }
})

it('applies profile database options from an existing manifest after the base env and before ingress', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'docker-existing-database-'))
  try {
    await Promise.all([
      writeFile(
        join(root, '.generated-database.yml'),
        'services: {postgresql: {image: "postgres:18"}, catalog: {image: "mongo:8"}}'
      ),
      writeFile(
        join(root, 'defaults.env'),
        'DATABASE_HOST=database\nDATABASE_URL=jdbc:postgresql://database:5432/demo\nSOURCE=base\nPUBLIC_ADDRESS=192.0.2.1\n'
      ),
      writeFile(
        join(root, 'runtime.env'),
        'DATABASE_HOST=manual-host\nSOURCE=fallback\nPUBLIC_ADDRESS=192.0.2.2\n'
      )
    ])
    const discovered = await workspaceManifests(
      { root, profileStorage: join(root, 'storage') },
      profile
    )
    expect(discovered.detectedDatabases?.names).toEqual(['PostgreSQL', 'Document store'])
    expect(discovered.generated).toBeUndefined()
    expect(discovered.database).toMatchObject({
      projectFile: 'database.yml',
      override: false,
      selected: ['postgres', 'catalog']
    })
    const inputs = await readComposeProfileInputs(root, profile, discovered.configuration?.env)
    expect(parseEnv(renderEffectiveEnv(inputs, '10.128.33.10') ?? '')).toEqual({
      DATABASE_HOST: 'postgresql',
      DATABASE_URL: 'jdbc:postgresql://postgresql:5432/demo',
      CATALOG_HOST: 'catalog',
      SOURCE: 'base',
      PUBLIC_ADDRESS: '10.128.33.10'
    })
    const storage = join(root, 'storage')
    await saveDatabaseSelection(storage, profile.id, ['catalog', 'alternate'], true)
    const overridden = await workspaceManifests({ root, profileStorage: storage }, profile)
    expect(overridden.database?.override).toBe(true)
    expect(overridden.detectedDatabases).toBeUndefined()
    expect(overridden.configuration?.env.DATABASE_HOST).toBe('alternate')
    expect(overridden.generated?.projectKey).toBe(
      JSON.stringify(['database.yml', 'demo', ['alternate', 'catalog']])
    )
    expect(overridden.manifests.find(({ file }) => file === 'database.yml')?.files).toEqual([
      join(storage, 'generated-databases.yml')
    ])
    await saveDatabaseSelection(storage, profile.id, [])
    const restored = await workspaceManifests({ root, profileStorage: storage }, profile)
    expect(restored.detectedDatabases?.names).toEqual(discovered.detectedDatabases?.names)
    expect(restored.configuration?.env.DATABASE_HOST).toBe('postgresql')
    expect(restored.manifests.find(({ file }) => file === 'database.yml')?.files).toEqual([
      join(root, '.generated-database.yml')
    ])
    await unlink(join(root, 'defaults.env'))
    const fallback = await readComposeProfileInputs(root, profile, discovered.configuration?.env)
    expect(parseEnv(fallback.source ?? '')).toMatchObject({
      DATABASE_HOST: 'postgresql',
      SOURCE: 'fallback'
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('detects a renamed database by its base image when a Compose override omits the image', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'docker-database-override-'))
  try {
    await Promise.all([
      writeFile(join(root, 'compose.yaml'), 'services: {database: {image: "postgres:18"}}'),
      writeFile(
        join(root, 'compose.override.yaml'),
        'services: {database: {environment: {TZ: UTC}}}'
      )
    ])
    const composeProfile = {
      ...profile,
      databases: { ...profile.databases!, manifest: 'compose.yaml' }
    }
    const discovered = await workspaceManifests(
      { root, profileStorage: join(root, 'storage') },
      composeProfile
    )
    expect(discovered.configuration?.env).toEqual({
      DATABASE_HOST: 'database',
      DATABASE_URL: 'jdbc:postgresql://database:5432/demo'
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
