import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { discoverIsolationManifests } from './workspace-manifests'

it('discovers root Compose YAML by its contents and groups the standard override', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'orca-compose-discovery-'))
  try {
    const files = {
      'compose.yml': 'services: {web: {image: nginx}}',
      'compose.override.yaml': 'networks: {default: {}}',
      'docker-dependencies.yml': 'services: {db: {image: redis}}',
      'services-local.yaml': 'services: {cache: {image: redis}}',
      'other.yml': 'services: [postgres]',
      'ci.yaml': 'jobs: {build: {}}'
    }
    await Promise.all(
      Object.entries(files).map(([name, source]) => writeFile(join(root, name), source))
    )
    const discovered = await discoverIsolationManifests(root)
    expect(
      discovered.map(({ file, files }) => [file, files.map((path) => path.slice(root.length + 1))])
    ).toEqual([
      ['compose.yml', ['compose.yml', 'compose.override.yaml']],
      ['docker-dependencies.yml', ['docker-dependencies.yml']],
      ['services-local.yaml', ['services-local.yaml']]
    ])
  } finally {
    await rm(root, { recursive: true })
  }
})
