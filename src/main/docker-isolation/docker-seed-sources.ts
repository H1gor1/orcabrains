import { relative, resolve } from 'node:path'
import { z } from 'zod'
import type { DockerSeedSource } from '../../shared/docker-isolation/docker-isolation-contract'
import { execDocker } from '../docker-services/docker-cli'
import { DOCKER_SEED_VOLUME_LABEL, dockerVolumeName } from './docker-volume-copy'
import { readDocker } from './docker-isolation-resources'

export const seedContainerId = /^[a-f0-9]{64}$/

const sourceFormat = `{"Id":{{json .Id}},"Name":{{json .Name}},"Image":{{json .Config.Image}},"Command":{{json .Config.Cmd}},"State":{{json .State}},"Mounts":{{json .Mounts}},"HostMounts":{{json (index .HostConfig "Mounts")}},"AutoRemove":{{json .HostConfig.AutoRemove}},"StopTimeout":{{json (index .Config "StopTimeout")}},"Service":{{json (index .Config.Labels "com.docker.compose.service")}},"WorkingDir":{{json (index .Config.Labels "com.docker.compose.project.working_dir")}},"Helper":{{json (index .Config.Labels "${DOCKER_SEED_VOLUME_LABEL}")}}}`

const sourceSchema = z.lazy(() =>
  z.object({
    Id: z.string().regex(seedContainerId),
    Name: z.string(),
    Image: z.string(),
    Command: z.array(z.string()).nullable(),
    State: z.object({ Status: z.string(), ExitCode: z.number(), OOMKilled: z.boolean() }),
    Mounts: z
      .array(
        z.object({
          Type: z.string(),
          Name: z.string().optional(),
          Destination: z.string(),
          Driver: z.string().optional()
        })
      )
      .nullable(),
    HostMounts: z
      .array(
        z.object({
          Target: z.string(),
          VolumeOptions: z.object({ Subpath: z.string().optional() }).nullish()
        })
      )
      .nullish(),
    AutoRemove: z.boolean(),
    StopTimeout: z.number().int().nullish(),
    Service: z.string().nullish(),
    WorkingDir: z.string().nullish(),
    Helper: z.string().nullish()
  })
)

type Container = z.infer<typeof sourceSchema>

function listMounts(container: Container): DockerSeedSource['mounts'] {
  const subpaths = new Set(
    container.HostMounts?.filter(({ VolumeOptions }) => VolumeOptions?.Subpath).map(
      ({ Target }) => Target
    )
  )
  return (container.Mounts ?? []).flatMap(({ Type, Name, Destination, Driver }) =>
    Type === 'volume' &&
    Name &&
    Driver === 'local' &&
    dockerVolumeName.test(Name) &&
    !subpaths.has(Destination)
      ? [{ name: Name, target: Destination }]
      : []
  )
}

function toSource(container: Container, primaryRoot?: string): DockerSeedSource | null {
  const mounts = listMounts(container)
  if (
    !mounts.length ||
    container.AutoRemove ||
    container.Helper ||
    !['running', 'exited', 'created'].includes(container.State.Status)
  ) {
    return null
  }
  return {
    id: container.Id,
    name: container.Name.replace(/^\//, ''),
    image: container.Image,
    service: container.Service || undefined,
    primary: !!(
      primaryRoot &&
      container.WorkingDir &&
      relative(primaryRoot, resolve(container.WorkingDir)) === ''
    ),
    running: container.State.Status === 'running',
    mounts
  }
}

export function isAnonymousSeedVolume(
  name: string,
  labels: Record<string, string> | null
): boolean {
  return (
    !!(labels && Object.hasOwn(labels, 'com.docker.volume.anonymous')) ||
    (/^[a-f0-9]{64}$/.test(name) &&
      !labels?.['com.docker.compose.project'] &&
      !labels?.['com.docker.compose.volume'])
  )
}

async function classifySeedMounts(docker: string, sources: DockerSeedSource[]): Promise<void> {
  const names = [...new Set(sources.flatMap(({ mounts }) => mounts.map(({ name }) => name)))]
  const inspected = new Map<string, boolean>()
  for (let offset = 0; offset < names.length; offset += 32) {
    const result = await execDocker(docker, [
      'volume',
      'inspect',
      '--format',
      '{{json .Name}}\t{{json .Labels}}',
      ...names.slice(offset, offset + 32)
    ])
    if (!result.ok && !/no such volume|volume .+ not found/i.test(result.stderr)) {
      throw new Error('Unable to inspect Docker seed volume labels.')
    }
    for (const line of result.stdout.trim().split(/\r?\n/).filter(Boolean)) {
      const [nameJson, labelsJson] = line.split('\t')
      const name: string = JSON.parse(nameJson)
      const labels: Record<string, string> | null = JSON.parse(labelsJson)
      inspected.set(name, isAnonymousSeedVolume(name, labels))
    }
  }
  for (const source of sources) {
    source.mounts = source.mounts.flatMap((mount) =>
      inspected.has(mount.name) ? [{ ...mount, anonymous: inspected.get(mount.name) }] : []
    )
  }
}

export async function listSeedSources(
  docker: string,
  primaryRoot?: string
): Promise<DockerSeedSource[]> {
  const ids = (await readDocker(docker, ['container', 'ls', '--all', '--quiet', '--no-trunc']))
    .split(/\r?\n/)
    .filter((id) => seedContainerId.test(id))
  const sources: DockerSeedSource[] = []
  for (let offset = 0; offset < ids.length; offset += 32) {
    const batch = ids.slice(offset, offset + 32)
    const result = await execDocker(docker, [
      'container',
      'inspect',
      '--format',
      sourceFormat,
      ...batch
    ])
    if (!result.ok && !/no such object|no such container/i.test(result.stderr)) {
      throw new Error(result.stderr.trim() || 'Unable to inspect Docker containers.')
    }
    for (const row of result.stdout.trim().split(/\r?\n/).filter(Boolean)) {
      const source = toSource(sourceSchema.parse(JSON.parse(row)), primaryRoot)
      if (source) {
        sources.push(source)
      }
    }
  }
  await classifySeedMounts(docker, sources)
  return sources
    .filter(({ mounts }) => mounts.length > 0)
    .sort(
      (left, right) =>
        Number(right.primary) - Number(left.primary) || left.name.localeCompare(right.name)
    )
}

async function inspectContainer(docker: string, id: string): Promise<Container> {
  return sourceSchema.parse(
    JSON.parse(await readDocker(docker, ['container', 'inspect', '--format', sourceFormat, id]))
  )
}

function wrapsMongod(container: Container): boolean {
  const [shell, option, script] = container.Command ?? []
  return Boolean(
    shell &&
    /(?:^|\/)(?:ba)?sh$/.test(shell) &&
    option === '-c' &&
    script &&
    /\bdocker-entrypoint\.sh\s+mongod\b/.test(script) &&
    listMounts(container).some(({ target }) => target === '/data/db')
  )
}

async function stopSeedSource(
  docker: string,
  container: Container,
  wrappedMongo: boolean
): Promise<void> {
  const grace = Math.max(120, container.StopTimeout ?? 0)
  const timeout = (grace + 30) * 1000
  if (wrappedMongo) {
    // A shell wrapper can swallow Docker's stop signal before it reaches mongod.
    await readDocker(docker, [
      'container',
      'exec',
      container.Id,
      'sh',
      '-c',
      `pid=$(pgrep -x mongod) || exit 1
case "$pid" in ''|*[!0-9]*) echo 'Expected exactly one mongod process.' >&2; exit 1;; esac
if tr '\\000' '\\n' < "/proc/$pid/cmdline" | grep -Fxq -- --fork; then
  echo 'MongoDB is still initializing. Try again after it starts.' >&2
  exit 1
fi
kill -TERM "$pid"`
    ])
    await readDocker(docker, ['container', 'wait', container.Id], timeout)
    return
  }
  await readDocker(docker, ['container', 'stop', '--time', String(grace), container.Id], timeout)
}

export async function withSeedSourceStopped(
  docker: string,
  source: DockerSeedSource,
  capture: () => Promise<void>
): Promise<void> {
  const current = await inspectContainer(docker, source.id)
  const candidate = toSource(current)
  if (!candidate || candidate.running !== source.running) {
    throw new Error(
      `Container ${source.name} changed state. Refresh the source list and try again.`
    )
  }
  let failure: { error: unknown } | undefined
  const wrappedMongo = wrapsMongod(current)
  try {
    if (source.running) {
      await stopSeedSource(docker, current, wrappedMongo)
    }
    const { State: state } = await inspectContainer(docker, source.id)
    const cleanExit = state.ExitCode === 0 || (!wrappedMongo && state.ExitCode === 143)
    if (!['exited', 'created'].includes(state.Status) || state.OOMKilled || !cleanExit) {
      const reason = state.OOMKilled
        ? 'out of memory'
        : `state ${state.Status}, exit code ${state.ExitCode}`
      const retry = source.running
        ? ''
        : ' Start the source, wait for it to be ready, then generate the seed again.'
      throw new Error(`Container ${source.name} did not shut down cleanly (${reason}).${retry}`)
    }
    await capture()
  } catch (error) {
    failure = { error }
  }
  if (source.running) {
    try {
      await readDocker(docker, ['container', 'start', source.id], 120_000)
      if ((await inspectContainer(docker, source.id)).State.Status !== 'running') {
        throw new Error('The container exited after starting.')
      }
    } catch (error) {
      const preceding = failure ? `${String(failure.error)} ` : ''
      throw new Error(`${preceding}Could not restart ${source.name}: ${String(error)}`, {
        cause: error
      })
    }
  }
  if (failure) {
    throw failure.error
  }
}
