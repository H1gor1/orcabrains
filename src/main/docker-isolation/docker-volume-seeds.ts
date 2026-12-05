import { createHash, randomUUID } from 'node:crypto'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import type {
  DockerSeedCatalog,
  DockerSeedSource,
  DockerVolumeSeed
} from '../../shared/docker-isolation/docker-isolation-contract'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { withFileTransactionLock } from '../filesystem/file-transaction-lock'
import type { ResolvedIsolatedCompose } from './compose'
import { readDocker } from './docker-isolation-resources'
import { listSeedSources, withSeedSourceStopped } from './docker-seed-sources'
import {
  assertVolumeAvailable,
  copyDockerVolume,
  createCopyVolume,
  DOCKER_SEED_VOLUME_LABEL,
  dockerVolumeName,
  inspectSeedVolume,
  prepareVolumeCopy,
  removeCopyVolumes
} from './docker-volume-copy'

const seedSchema = z.lazy(() =>
  z.object({
    id: z.string(),
    name: z.string(),
    image: z.string(),
    service: z.string().optional(),
    generation: z.uuid(),
    createdAt: z.number(),
    mounts: z.array(z.object({ target: z.string(), volume: z.string().regex(dockerVolumeName) }))
  })
)
const catalogSchema = z.lazy(() => z.array(seedSchema))
type VolumeSeedRecord = z.infer<typeof seedSchema>

async function seedCatalogPath(docker: string, directory: string): Promise<string> {
  const engine = await readDocker(docker, ['info', '--format', '{{.ID}}/{{.OSType}}'])
  if (!engine.endsWith('/linux')) {
    throw new Error('Volume seeds require Docker in Linux container mode.')
  }
  const engineKey = createHash('sha256').update(engine).digest('hex').slice(0, 24)
  return join(directory, `${engineKey}.json`)
}

async function readCatalog(path: string): Promise<VolumeSeedRecord[]> {
  try {
    return catalogSchema.parse(JSON.parse(await readFile(path, 'utf8')))
  } catch (error) {
    if (isDefinitiveAbsence(error)) {
      return []
    }
    throw error
  }
}

async function publishCatalog(path: string, records: VolumeSeedRecord[]): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`
  try {
    await writeFile(temporary, JSON.stringify(records), { mode: 0o600, flag: 'wx' })
    await rename(temporary, path)
  } catch (error) {
    await unlink(temporary).catch(() => undefined)
    throw error
  }
}

function seedId(name: string): string {
  return createHash('sha256').update(name).digest('hex').slice(0, 24)
}

function presentSeed(seed: VolumeSeedRecord): DockerVolumeSeed {
  return {
    id: seed.id,
    name: seed.name,
    image: seed.image,
    createdAt: seed.createdAt,
    targets: seed.mounts.map(({ target }) => target)
  }
}

export async function listVolumeSeeds(
  docker: string,
  directory: string,
  primaryRoot?: string
): Promise<DockerSeedCatalog> {
  const [sources, seeds] = await Promise.all([
    listSeedSources(docker, primaryRoot),
    seedCatalogPath(docker, directory).then(readCatalog)
  ])
  return { sources, seeds: seeds.map(presentSeed) }
}

async function selectSource(
  docker: string,
  containerId: string,
  selectedTargets: string[],
  expectedRunning: boolean
): Promise<{ source: DockerSeedSource; mounts: DockerSeedSource['mounts'] }> {
  const source = (await listSeedSources(docker)).find(({ id }) => id === containerId)
  const targets = new Set(selectedTargets)
  const mounts = source?.mounts.filter(({ target }) => targets.has(target))
  if (!source || !mounts?.length || mounts.length !== targets.size) {
    throw new Error('The selected container or volumes are no longer available.')
  }
  if (source.running !== expectedRunning) {
    throw new Error('The container changed state. Refresh the source list and confirm again.')
  }
  return { source, mounts }
}

export async function generateVolumeSeed(
  docker: string,
  directory: string,
  request: { containerId: string; targets: string[]; expectedRunning: boolean }
): Promise<DockerVolumeSeed> {
  const path = await seedCatalogPath(docker, directory)
  const sourceLock = join(dirname(directory), 'containers', request.containerId)
  return withFileTransactionLock(sourceLock, () =>
    withFileTransactionLock(path, async () => {
      const { source, mounts } = await selectSource(
        docker,
        request.containerId,
        request.targets,
        request.expectedRunning
      )
      const previous = await readCatalog(path)
      const generation = randomUUID()
      const inputs = [...new Set(mounts.map(({ name }) => name))]
      for (const input of inputs) {
        if (!(await inspectSeedVolume(docker, input))) {
          throw new Error(`Docker volume ${input} is missing.`)
        }
        await assertVolumeAvailable(docker, input, source.id)
      }
      await prepareVolumeCopy(docker)
      const copies = new Map(
        inputs.map((name, index) => [name, `orca-seed-${generation}-${index}`])
      )
      const created: string[] = []
      let record: VolumeSeedRecord
      try {
        for (const name of copies.values()) {
          await createCopyVolume(docker, name, { [DOCKER_SEED_VOLUME_LABEL]: generation })
          created.push(name)
        }
        await withSeedSourceStopped(docker, source, async () => {
          for (const [input, destination] of copies) {
            await assertVolumeAvailable(docker, input)
            await copyDockerVolume(docker, input, destination)
            await assertVolumeAvailable(docker, input)
          }
        })
        record = seedSchema.parse({
          id: seedId(source.name),
          name: source.name,
          image: source.image,
          service: source.service,
          generation,
          createdAt: Date.now(),
          mounts: mounts.map(({ target, name }) => ({ target, volume: copies.get(name) }))
        })
        await publishCatalog(path, [record, ...previous.filter(({ id }) => id !== record.id)])
      } catch (error) {
        await removeCopyVolumes(docker, created, DOCKER_SEED_VOLUME_LABEL, generation)
        throw error
      }
      for (const old of previous.filter(({ id }) => id === record.id)) {
        await removeCopyVolumes(
          docker,
          [...new Set(old.mounts.map(({ volume }) => volume))],
          DOCKER_SEED_VOLUME_LABEL,
          old.generation
        )
      }
      return presentSeed(record)
    })
  )
}

function resolveSeedDestinations(
  seed: VolumeSeedRecord,
  resolved: ResolvedIsolatedCompose,
  serviceName?: string
) {
  const required = new Set(seed.mounts.map(({ target }) => target))
  const candidates = Object.entries(resolved.model.services).flatMap(([name, service]) => {
    const named = new Map(
      (service.volumes ?? []).flatMap((mount) => {
        const resource = mount.source && resolved.model.volumes?.[mount.source]
        return mount.target &&
          mount.type === 'volume' &&
          mount.source &&
          resource &&
          !mount.volume?.subpath
          ? [[mount.target, { key: mount.source, resource }] as const]
          : []
      })
    )
    return [...required].every((target) => named.has(target))
      ? [{ name, named, image: service.image }]
      : []
  })
  const matchingService = candidates.find(
    ({ name }) => name === (serviceName ?? seed.service ?? seed.name)
  )
  const matchingImages = candidates.filter(({ image }) => image === seed.image)
  const selected = serviceName
    ? matchingService
    : (matchingService ??
      (matchingImages.length === 1 ? matchingImages[0] : undefined) ??
      (candidates.length === 1 ? candidates[0] : undefined))
  if (!selected) {
    throw new Error(
      candidates.length && !serviceName
        ? `Choose the destination Compose service: ${candidates.map(({ name }) => name).join(', ')}.`
        : 'This Compose file has no service with matching named volume mounts for the seed.'
    )
  }
  const destinations = new Map<string, { source: string; labels: Record<string, string> }>()
  for (const mount of seed.mounts) {
    const destination = selected.named.get(mount.target)
    if (!destination) {
      throw new Error(`The destination for ${mount.target} is missing.`)
    }
    const existing = destinations.get(destination.resource.name)
    if (existing && existing.source !== mount.volume) {
      throw new Error('Several seed volumes would write to the same destination volume.')
    }
    destinations.set(destination.resource.name, {
      source: mount.volume,
      labels: {
        ...destination.resource.labels,
        'com.docker.compose.project': resolved.project,
        'com.docker.compose.volume': destination.key
      }
    })
  }
  return destinations
}

export async function restoreVolumeSeed(
  docker: string,
  directory: string,
  id: string,
  resolved: ResolvedIsolatedCompose,
  serviceName?: string
): Promise<void> {
  const path = await seedCatalogPath(docker, directory)
  await withFileTransactionLock(path, async () => {
    const record = (await readCatalog(path)).find((seed) => seed.id === id)
    if (!record) {
      throw new Error('The selected Docker seed is no longer available.')
    }
    const destinations = resolveSeedDestinations(record, resolved, serviceName)
    for (const [name, { source }] of destinations) {
      if (
        (await inspectSeedVolume(docker, source))?.Labels?.[DOCKER_SEED_VOLUME_LABEL] !==
        record.generation
      ) {
        throw new Error('A volume belonging to the selected Docker seed is missing.')
      }
      if (await inspectSeedVolume(docker, name)) {
        throw new Error(`Volume ${name} already exists. Choose a worktree with fresh volumes.`)
      }
      await assertVolumeAvailable(docker, source)
    }
    await prepareVolumeCopy(docker)
    const restoredBy = randomUUID()
    const created: string[] = []
    try {
      for (const [name, { source, labels }] of destinations) {
        await createCopyVolume(docker, name, { ...labels, [DOCKER_SEED_VOLUME_LABEL]: restoredBy })
        created.push(name)
        await copyDockerVolume(docker, source, name)
        if (
          (await inspectSeedVolume(docker, source))?.Labels?.[DOCKER_SEED_VOLUME_LABEL] !==
          record.generation
        ) {
          throw new Error(
            'A volume belonging to the selected Docker seed disappeared during the copy.'
          )
        }
      }
    } catch (error) {
      await removeCopyVolumes(docker, created, DOCKER_SEED_VOLUME_LABEL, restoredBy)
      throw error
    }
  })
}
