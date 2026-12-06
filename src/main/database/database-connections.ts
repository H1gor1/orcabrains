import { randomUUID } from 'node:crypto'
import { mkdir, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  DATABASE_DRIVER_CATALOG,
  type DatabaseConnectionDraft,
  type DatabaseConnectionProfile
} from '../../shared/database/database-contract'
import { runKeyedSerializedOperation } from '../../shared/concurrency/keyed-serialized-operations'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { getSecretStore } from '../../shared/secure-storage/secret-store'
import { durableWriteTempPath, writeFileDurable } from '../filesystem/durable-file-write'

export const databaseDriverSchema = lazyZodSchema(() =>
  z.enum(DATABASE_DRIVER_CATALOG.map((driver) => driver.id))
)
export const databaseProfileIdSchema = lazyZodSchema(() => z.uuid())
const profileSchema = lazyZodSchema(() =>
  z.object({
    id: databaseProfileIdSchema,
    driver: databaseDriverSchema,
    name: z.string().trim().min(1).max(120),
    remember: z.boolean()
  })
)
export const databaseDraftSchema = lazyZodSchema(() =>
  profileSchema.extend({
    id: databaseProfileIdSchema.optional(),
    url: z.string().trim().min(1).max(8192)
  })
)
const persistedSchema = lazyZodSchema(() =>
  z.object({ profile: profileSchema, sealedUrl: z.base64() })
)

export class DatabaseConnections {
  private readonly session = new Map<string, { profile: DatabaseConnectionProfile; url: string }>()
  private readonly writes = new Map<string, Promise<void>>()

  constructor(private readonly directory: string) {}

  private path(id: string): string {
    return join(this.directory, `${databaseProfileIdSchema.parse(id)}.json`)
  }

  private async read(id: string): Promise<z.infer<typeof persistedSchema> | null> {
    const text = await readFile(this.path(id), 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return null
      }
      throw error
    })
    if (text === null) {
      return null
    }
    const record = persistedSchema.parse(JSON.parse(text))
    if (record.profile.id !== id) {
      throw new Error('The database connection profile does not match its file.')
    }
    return record
  }

  async list(): Promise<DatabaseConnectionProfile[]> {
    const files = await readdir(this.directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return []
      }
      throw error
    })
    const ids = files
      .filter((file) => file.endsWith('.json'))
      .map((file) => file.slice(0, -5))
      .filter((id) => databaseProfileIdSchema.safeParse(id).success && !this.session.has(id))
    const records = await Promise.all(ids.map((id) => this.read(id)))
    return [
      ...records.flatMap((record) => (record ? [record.profile] : [])),
      ...Array.from(this.session.values(), (record) => record.profile)
    ].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  }

  async readUrl(id: string): Promise<string> {
    return (await this.readTarget(id)).url
  }

  async readTarget(
    id: string
  ): Promise<{ driver: DatabaseConnectionProfile['driver']; url: string }> {
    const session = this.session.get(id)
    if (session) {
      return { driver: session.profile.driver, url: session.url }
    }
    const record = await this.read(id)
    if (!record) {
      throw new Error('This database connection was removed.')
    }
    return {
      driver: record.profile.driver,
      url: getSecretStore().decryptString(Buffer.from(record.sealedUrl, 'base64'))
    }
  }

  save({
    id = randomUUID(),
    name,
    driver,
    remember,
    url
  }: DatabaseConnectionDraft): Promise<DatabaseConnectionProfile> {
    return runKeyedSerializedOperation(this.writes, id, async () => {
      const profile = { id, name, driver, remember }
      if (!remember) {
        await rm(this.path(id), { force: true })
        this.session.set(id, { profile, url })
        return profile
      }
      const secretStore = getSecretStore()
      if (secretStore.describeSealing?.().kind !== 'os-keychain') {
        throw new Error(
          'The system keychain is unavailable. Turn off “Remember on this device” to use this connection for this session.'
        )
      }
      const cipher = await (secretStore.encryptStringAsync?.(url) ?? secretStore.encryptString(url))
      await mkdir(this.directory, { recursive: true, mode: 0o700 })
      const file = this.path(id)
      await writeFileDurable(
        durableWriteTempPath(file),
        file,
        JSON.stringify({ profile, sealedUrl: cipher.toString('base64') }),
        0o600
      )
      this.session.delete(id)
      return profile
    })
  }

  remove(id: string): Promise<void> {
    return runKeyedSerializedOperation(this.writes, id, async () => {
      await rm(this.path(id), { force: true })
      this.session.delete(id)
    })
  }
}
