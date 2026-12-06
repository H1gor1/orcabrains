import { chmod, lstat, mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { compareAppVersions } from '../../shared/app-lifecycle/identity/app-version'
import {
  DATABASE_DRIVER_CATALOG,
  type DatabaseDriver,
  type DatabaseDriverId
} from '../../shared/database/database-contract'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { ORCABRAINS_RELEASES } from '../../shared/updater/release-channel'
import { getMainHttpClient } from '../network/http-client'
import { downloadVerifiedArchive } from '../node-runtime/runtime-archive-download'

const TARGETS = new Set(['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-x64'])
const TARGET = `${process.platform}-${process.arch}`
const MAX_DRIVER_BYTES = 128 * 1024 * 1024
const REPO = new URL(ORCABRAINS_RELEASES).pathname.replace(/^\/|\/releases$/g, '')
const RELEASE_TAG_PREFIX = 'orcabrains-db-v'
const PROTOCOL_VERSION = 1
const RELEASE_TAG = /^orcabrains-db-v1\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/
const RELEASE_PAGE_SIZE = 100

const releasePageSchema = lazyZodSchema(() =>
  z.array(
    z.object({
      tag_name: z.string(),
      draft: z.boolean(),
      prerelease: z.boolean(),
      assets: z.array(
        z.object({
          name: z.string(),
          state: z.string(),
          size: z.number().int(),
          digest: z.string().nullish()
        })
      )
    })
  )
)

function driverFileName(driver: DatabaseDriverId): string {
  const extension = process.platform === 'win32' ? '.exe' : ''
  return `orca-db-driver-v${PROTOCOL_VERSION}-${driver}-${TARGET}${extension}`
}

async function findDriverAsset(fileName: string): Promise<{ url: string; sha256: string } | null> {
  const http = getMainHttpClient()
  for (let page = 1; ; page += 1) {
    const response = await http.fetch(
      `https://api.github.com/repos/${REPO}/releases?per_page=${RELEASE_PAGE_SIZE}&page=${page}`,
      {
        headers: { Accept: 'application/vnd.github+json' },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000)
      }
    )
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      throw new Error(`Could not reach the database driver catalog (HTTP ${response.status}).`)
    }
    const releases = releasePageSchema.parse(await response.json())
    const compatible = releases
      .filter(
        (release) => !release.draft && release.prerelease && RELEASE_TAG.test(release.tag_name)
      )
      .sort((a, b) =>
        compareAppVersions(
          b.tag_name.slice(RELEASE_TAG_PREFIX.length),
          a.tag_name.slice(RELEASE_TAG_PREFIX.length)
        )
      )
    for (const release of compatible) {
      const asset = release.assets.find(
        (item) => item.name === fileName && item.state === 'uploaded'
      )
      if (!asset) {
        continue
      }
      if (
        !asset.digest ||
        !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
        asset.size < 1 ||
        asset.size > MAX_DRIVER_BYTES
      ) {
        throw new Error('The database driver release has invalid file metadata.')
      }
      return {
        url: `${ORCABRAINS_RELEASES}/download/${release.tag_name}/${fileName}`,
        sha256: asset.digest.slice('sha256:'.length)
      }
    }
    if (releases.length < RELEASE_PAGE_SIZE) {
      return null
    }
  }
}

export class DatabaseDriverInstallation {
  private readonly pending = new Map<DatabaseDriverId, Promise<void>>()

  constructor(private readonly directory: string) {}

  async listDrivers(): Promise<DatabaseDriver[]> {
    return Promise.all(
      DATABASE_DRIVER_CATALOG.map(async (driver): Promise<DatabaseDriver> => ({
        ...driver,
        status: (await this.installedDriver(driver.id))
          ? 'installed'
          : TARGETS.has(TARGET)
            ? 'downloadable'
            : 'unavailable'
      }))
    )
  }

  async installedDriver(driver: DatabaseDriverId): Promise<string | null> {
    const path = join(this.directory, driverFileName(driver))
    const file = await lstat(path).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return null
      }
      throw error
    })
    const executable = process.platform === 'win32' || Boolean(file && file.mode & 0o100)
    return file?.isFile() && file.size > 0 && executable ? path : null
  }

  install(driver: DatabaseDriverId): Promise<void> {
    const current = this.pending.get(driver)
    if (current) {
      return current
    }
    const installing = this.download(driver).finally(() => this.pending.delete(driver))
    this.pending.set(driver, installing)
    return installing
  }

  private async download(driver: DatabaseDriverId): Promise<void> {
    if (await this.installedDriver(driver)) {
      return
    }
    if (!TARGETS.has(TARGET)) {
      throw new Error('Database drivers are unavailable on this platform.')
    }
    const fileName = driverFileName(driver)
    const asset = await findDriverAsset(fileName)
    if (!asset) {
      throw new Error('A database driver for this platform has not been published yet.')
    }

    await mkdir(this.directory, { recursive: true, mode: 0o700 })
    const temporaryDirectory = await mkdtemp(join(this.directory, '.download-'))
    const temporaryFile = join(temporaryDirectory, fileName)
    try {
      await downloadVerifiedArchive(
        {
          label: 'Database driver',
          url: asset.url,
          archiveSha256: asset.sha256,
          maxArchiveBytes: MAX_DRIVER_BYTES
        },
        temporaryFile,
        getMainHttpClient().fetch,
        AbortSignal.timeout(120_000),
        [],
        undefined,
        15_000
      )
      if (process.platform !== 'win32') {
        await chmod(temporaryFile, 0o700)
      }
      await rename(temporaryFile, join(this.directory, fileName))
    } finally {
      await rm(temporaryDirectory, { recursive: true, force: true })
    }
  }
}
