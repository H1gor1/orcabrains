import { createHash, randomUUID } from 'node:crypto'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import type {
  DockerSeedCatalog,
  DockerSeedSource,
  DockerSeedSelection,
  DockerVolumeSeed
} from '../../shared/docker-isolation/docker-isolation-contract'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'
import { withFileTransactionLock } from '../filesystem/file-transaction-lock'
import type { ResolvedIsolatedCompose } from './compose'
import { readDocker } from './docker-isolation-resources'
import { planSeedRestore } from './docker-seed-destinations'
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
    mounts: z.array(
      z.object({
        target: z.string(),
        volume: z.string().regex(dockerVolumeName),
        anonymous: z.boolean().optional()
      })
    )
  })
)
const catalogSchema = z.lazy(() => z.array(seedSchema))
export type VolumeSeedRecord = z.infer<typeof seedSchema>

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
          mounts: mounts.map(({ target, name, anonymous }) => ({
            target,
            volume: copies.get(name),
            anonymous
          }))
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

export async function restoreVolumeSeeds(
  docker: string,
  directory: string,
  selections: DockerSeedSelection[],
  resolved: ResolvedIsolatedCompose
): Promise<void> {
  const path = await seedCatalogPath(docker, directory)
  await withFileTransactionLock(path, async () => {
    const catalog = await readCatalog(path)
    const selected = new Set(selections.map(({ id }) => id))
    const legacy = catalog.some(
      ({ id, mounts }) =>
        selected.has(id) && mounts.some(({ anonymous }) => anonymous === undefined)
    )
    const sources = legacy ? await listSeedSources(docker) : []
    const destinations = planSeedRestore(catalog, selections, resolved, sources)
    for (const [name, { source, generation }] of destinations) {
      if (
        (await inspectSeedVolume(docker, source))?.Labels?.[DOCKER_SEED_VOLUME_LABEL] !== generation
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
      for (const [name, { source, labels, generation }] of destinations) {
        await createCopyVolume(docker, name, { ...labels, [DOCKER_SEED_VOLUME_LABEL]: restoredBy })
        created.push(name)
        await copyDockerVolume(docker, source, name)
        if (
          (await inspectSeedVolume(docker, source))?.Labels?.[DOCKER_SEED_VOLUME_LABEL] !==
          generation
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
