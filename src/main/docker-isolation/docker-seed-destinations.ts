import type {
  DockerSeedSelection,
  DockerSeedSource
} from '../../shared/docker-isolation/docker-isolation-contract'
import type { ResolvedIsolatedCompose } from './compose'
import type { VolumeSeedRecord } from './docker-volume-seeds'

function resolveSeedDestinations(
  seed: VolumeSeedRecord,
  resolved: ResolvedIsolatedCompose,
  sources: DockerSeedSource[],
  serviceName?: string
) {
  const source = sources.find(({ name, image }) => name === seed.name && image === seed.image)
  const optional = new Set(
    seed.mounts.flatMap(({ target, anonymous }) =>
      (anonymous ?? source?.mounts.find((mount) => mount.target === target)?.anonymous)
        ? [target]
        : []
    )
  )
  const required = seed.mounts.map(({ target }) => target).filter((target) => !optional.has(target))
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
    return required.every((target) => named.has(target)) &&
      seed.mounts.some(({ target }) => named.has(target))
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
        ? `Choose a destination service for seed ${seed.name}: ${candidates.map(({ name }) => name).join(', ')}.`
        : `No matching named volume mounts for seed ${seed.name}${serviceName ? ` in service ${serviceName}` : ''}.`
    )
  }
  const destinations = new Map<string, { source: string; labels: Record<string, string> }>()
  for (const mount of seed.mounts) {
    const destination = selected.named.get(mount.target)
    if (!destination) {
      continue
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

export function planSeedRestore(
  catalog: VolumeSeedRecord[],
  selections: DockerSeedSelection[],
  resolved: ResolvedIsolatedCompose,
  legacySources: DockerSeedSource[] = []
) {
  const records = new Map(catalog.map((seed) => [seed.id, seed]))
  const destinations = new Map<
    string,
    { source: string; labels: Record<string, string>; generation: string; seedName: string }
  >()
  for (const { id, service } of selections) {
    const record = records.get(id)
    if (!record) {
      throw new Error('A selected Docker seed is no longer available. Open the seed list again.')
    }
    for (const [name, destination] of resolveSeedDestinations(
      record,
      resolved,
      legacySources,
      service
    )) {
      const existing = destinations.get(name)
      if (existing) {
        throw new Error(
          `Seeds ${existing.seedName} and ${record.name} both target Docker volume ${name}. Choose different services or deselect one seed.`
        )
      }
      destinations.set(name, {
        ...destination,
        generation: record.generation,
        seedName: record.name
      })
    }
  }
  return destinations
}
