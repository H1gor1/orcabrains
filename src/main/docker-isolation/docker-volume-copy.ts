import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { execDocker } from '../docker-services/docker-cli'
import { readDocker } from './docker-isolation-resources'

export const DOCKER_SEED_VOLUME_LABEL = 'app.orcabrains.docker-seed'
const COPY_IMAGE = 'debian:bookworm-slim'
const COPY_TIMEOUT_MS = 30 * 60_000
export const dockerVolumeName = /^[a-zA-Z0-9][a-zA-Z0-9_.-]+$/

const volumeSchema = z.lazy(() =>
  z.object({
    Driver: z.string(),
    Options: z.record(z.string(), z.string()).nullable(),
    Labels: z.record(z.string(), z.string()).nullable()
  })
)

export async function inspectSeedVolume(docker: string, name: string) {
  if (!dockerVolumeName.test(name)) {
    throw new Error('Invalid Docker volume name.')
  }
  const result = await execDocker(docker, ['volume', 'inspect', '--format', '{{json .}}', name])
  if (!result.ok && /no such volume|volume .+ not found/i.test(result.stderr)) {
    return null
  }
  if (!result.ok) {
    throw new Error(
      `Cannot inspect Docker volume ${name}: ${result.stderr.trim() || result.spawnError}`
    )
  }
  const volume = volumeSchema.parse(JSON.parse(result.stdout))
  if (volume.Driver !== 'local' || Object.keys(volume.Options ?? {}).length > 0) {
    throw new Error(`Volume ${name} uses a custom driver or backing store.`)
  }
  return volume
}

export async function assertVolumeAvailable(
  docker: string,
  name: string,
  allowedContainer?: string
): Promise<void> {
  const attached = await readDocker(docker, [
    'container',
    'ls',
    '--quiet',
    '--no-trunc',
    '--filter',
    `volume=${name}`
  ])
  if (attached.split(/\r?\n/).some((id) => id && id !== allowedContainer)) {
    throw new Error(`Volume ${name} is in use by another active container.`)
  }
}

export async function prepareVolumeCopy(docker: string): Promise<void> {
  const image = await execDocker(docker, ['image', 'inspect', COPY_IMAGE])
  if (!image.ok) {
    await readDocker(docker, ['image', 'pull', COPY_IMAGE], 300_000)
  }
}

export async function createCopyVolume(
  docker: string,
  name: string,
  labels: Record<string, string>
): Promise<void> {
  await readDocker(docker, [
    'volume',
    'create',
    ...Object.entries(labels).flatMap(([key, value]) => ['--label', `${key}=${value}`]),
    name
  ])
  const volume = await inspectSeedVolume(docker, name)
  if (Object.entries(labels).some(([key, value]) => volume?.Labels?.[key] !== value)) {
    throw new Error(`Docker volume ${name} already exists with different ownership.`)
  }
}

export async function copyDockerVolume(docker: string, source: string, destination: string) {
  const helper = `orca-volume-copy-${randomUUID()}`
  try {
    await readDocker(
      docker,
      [
        'run',
        '--rm',
        '--name',
        helper,
        '--network',
        'none',
        '--read-only',
        '--pull',
        'never',
        '--label',
        `${DOCKER_SEED_VOLUME_LABEL}=copy`,
        '--mount',
        `type=volume,source=${source},target=/source,readonly,volume-nocopy`,
        '--mount',
        `type=volume,source=${destination},target=/destination,volume-nocopy`,
        COPY_IMAGE,
        'cp',
        '-a',
        '--sparse=always',
        '/source/.',
        '/destination/'
      ],
      COPY_TIMEOUT_MS
    )
  } catch (error) {
    // Killing a timed-out Docker CLI does not stop its copy container.
    await execDocker(docker, ['container', 'rm', '--force', helper])
    throw new Error(`Unable to copy Docker volume ${source}: ${String(error)}`)
  }
}

export async function removeCopyVolumes(
  docker: string,
  names: string[],
  label: string,
  owner: string
): Promise<void> {
  await Promise.all(
    names.map(async (name) => {
      try {
        if ((await inspectSeedVolume(docker, name))?.Labels?.[label] === owner) {
          await execDocker(docker, ['volume', 'rm', name])
        }
      } catch (error) {
        console.warn(`[docker-seed] Could not clean up volume ${name}:`, error)
      }
    })
  )
}
