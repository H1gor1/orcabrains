import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { _resetSecretStoreForTests, setSecretStore } from '../../shared/secure-storage/secret-store'
import { DatabaseConnections } from './database-connections'

test('keeps connection URLs out of plaintext storage and removes the sealed copy in session mode', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'orca-db-profiles-'))
  const url = 'postgres://fixture:private-password@localhost/fixture'
  setSecretStore({
    isEncryptionAvailable: () => true,
    describeProtectionGap: () => null,
    describeSealing: () => ({ kind: 'os-keychain' }),
    encryptString: (text) => Buffer.from(Buffer.from(text).toReversed()),
    decryptString: (cipher) => Buffer.from(cipher.toReversed()).toString()
  })
  try {
    const first = new DatabaseConnections(directory)
    const profile = await first.save({ name: 'Fixture', driver: 'postgres', url, remember: true })
    const file = join(directory, `${profile.id}.json`)
    expect(await readFile(file, 'utf8')).not.toContain('private-password')
    const restarted = new DatabaseConnections(directory)
    expect(await restarted.list()).toEqual([profile])
    expect(await restarted.readUrl(profile.id)).toBe(url)
    await restarted.save({ ...profile, url, remember: false })
    expect(await restarted.readUrl(profile.id)).toBe(url)
    expect(await new DatabaseConnections(directory).list()).toEqual([])
  } finally {
    _resetSecretStoreForTests()
    await rm(directory, { recursive: true, force: true })
  }
})
