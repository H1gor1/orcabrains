import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { setMainHttpClient } from '../network/http-client'
import { DatabaseDriverInstallation } from './database-driver-installation'

test('only publishes the executable that matches the release digest', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orca-database-drivers-'))
  const executable = 'verified driver payload'
  const digest = createHash('sha256').update(executable).digest('hex')
  const extension = process.platform === 'win32' ? '.exe' : ''
  const name = `orca-db-driver-v1-sqlite-${process.platform}-${process.arch}${extension}`
  let payload = 'corrupted driver payload'
  setMainHttpClient({
    proxySession: () => null,
    async fetch(url) {
      if (url.startsWith('https://api.github.com/')) {
        return Response.json([
          {
            tag_name: 'orcabrains-db-v1.0.0',
            draft: false,
            prerelease: true,
            assets: [
              {
                name,
                state: 'uploaded',
                size: executable.length,
                digest: `sha256:${digest}`
              }
            ]
          }
        ])
      }
      return new Response(payload)
    }
  })
  try {
    const installation = new DatabaseDriverInstallation(directory)
    await expect(installation.install('sqlite')).rejects.toThrow(/checksum/i)
    expect(await readdir(directory)).toEqual([])
    payload = executable
    await installation.install('sqlite')
    expect(await readFile(join(directory, name), 'utf8')).toBe(executable)
    expect(await installation.installedDriver('sqlite')).toBe(join(directory, name))
  } finally {
    setMainHttpClient(null)
    await rm(directory, { recursive: true, force: true })
  }
})

test('keeps legacy drivers usable until a verified grid upgrade is available', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orca-database-grid-'))
  const extension = process.platform === 'win32' ? '.exe' : ''
  const name = `orca-db-driver-v1-postgres-${process.platform}-${process.arch}${extension}`
  const legacy = 'legacy driver'
  const grid = 'grid driver'
  let gridPublished = false
  const release = (version: string, payload: string) => ({
    tag_name: `orcabrains-db-v${version}`,
    draft: false,
    prerelease: true,
    assets: [
      {
        name,
        state: 'uploaded',
        size: payload.length,
        digest: `sha256:${createHash('sha256').update(payload).digest('hex')}`
      }
    ]
  })

  setMainHttpClient({
    proxySession: () => null,
    async fetch(url) {
      if (url.startsWith('https://api.github.com/')) {
        return Response.json([
          release('1.0.0', legacy),
          ...(gridPublished ? [release('1.1.0', grid)] : [])
        ])
      }
      return new Response(url.includes('orcabrains-db-v1.1.0') ? grid : legacy)
    }
  })
  try {
    const installation = new DatabaseDriverInstallation(directory)
    await installation.install('postgres')
    await expect(installation.install('postgres', true)).rejects.toThrow(/not been published/)
    expect(await installation.installedDriver('postgres')).toBe(join(directory, name))
    expect(await installation.installedGridDriver('postgres')).toBeNull()

    gridPublished = true
    await installation.install('postgres', true)
    expect(await installation.installedDriver('postgres')).toBe(join(directory, 'grid', name))
    expect(await readFile(join(directory, 'grid', name), 'utf8')).toBe(grid)
    expect(await readFile(join(directory, name), 'utf8')).toBe(legacy)
  } finally {
    setMainHttpClient(null)
    await rm(directory, { recursive: true, force: true })
  }
})
