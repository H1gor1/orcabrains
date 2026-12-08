import { createHash } from 'node:crypto'
import { lstat, realpath, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path'
import {
  isDescendantOrEqualExact,
  isPathAbsentError
} from '../filesystem/local-file-io/filesystem-path-containment'
import type { BridgeNetworking, FixedSubnet } from './bridge-subnets'
import { configureComposeIngress } from './compose-ingress'
import {
  DOCKER_ISOLATION_BIND_IP,
  DOCKER_ISOLATION_INGRESS_LABEL,
  DOCKER_ISOLATION_MANIFEST_LABEL,
  DOCKER_ISOLATION_OWNER_LABEL
} from './docker-isolation-resources'
import type { ManagedBind } from './docker-managed-files'
import type { ComposeProfileInputs } from './docker-profile-compose'

type Resource = {
  name: string
  external?: boolean
  labels?: Record<string, string>
}
type Volume = Resource & { driver?: string; driver_opts?: Record<string, string> }
export type ComposeNetwork = Resource & {
  driver?: string
  driver_opts?: Record<string, string>
  internal?: boolean
  ipam?: { config?: { subnet: string; gateway: string; ip_range: string }[] }
}
type Mount = {
  type: string
  source?: string
  target?: string
  volume?: { subpath?: string }
  read_only?: boolean
  bind?: { propagation?: string; create_host_path?: boolean }
}
type Port = { target: number; published?: string; host_ip?: string; protocol?: string }
export type ComposeService = {
  image?: string
  build?: { tags?: string[] }
  pull_policy?: string
  container_name?: string
  privileged?: boolean
  network_mode?: string
  pid?: string
  ipc?: string
  volumes_from?: string[]
  external_links?: string[]
  environment?: Record<string, string | null>
  command?: string | string[] | null
  entrypoint?: string | string[] | null
  extra_hosts?: string[] | Record<string, string | string[]>
  networks?: Record<string, { ipv4_address?: string } | null>
  devices?: unknown[]
  scale?: number
  deploy?: { replicas?: number }
  ports?: Port[]
  volumes?: Mount[]
  labels?: Record<string, string>
}

export type ComposeModel = {
  name: string
  services: Record<string, ComposeService>
  volumes?: Record<string, Volume>
  networks?: Record<string, ComposeNetwork>
  configs?: Record<string, Resource>
  secrets?: Record<string, Resource>
}

function label(resource: Resource, owner: string): void {
  resource.labels = { ...resource.labels, [DOCKER_ISOLATION_OWNER_LABEL]: owner }
}

async function canonicalBindSource(path: string): Promise<string> {
  try {
    return await realpath(path)
  } catch (error) {
    if (!isPathAbsentError(error)) {
      throw error
    }
  }
  const info = await lstat(path).catch((error: unknown) => {
    if (!isPathAbsentError(error)) {
      throw error
    }
    return null
  })
  const parent = dirname(path)
  if (parent === path || info) {
    throw new Error(`Cannot resolve bind source ${path}.`)
  }
  return join(await canonicalBindSource(parent), basename(path))
}

async function isolateMount(
  mount: Mount,
  serviceName: string,
  cwd: string,
  allowedDirs: string[],
  primaryCheckout: string | undefined,
  managedBinds: ManagedBind[]
): Promise<void> {
  if (mount.type === 'volume' || mount.type === 'tmpfs' || mount.type === 'image') {
    return
  }
  const source = mount.source?.replaceAll('$$', () => '$')
  if (mount.type !== 'bind' || !source || !isAbsolute(source)) {
    throw new Error(`Service ${serviceName} uses an unsupported mount.`)
  }
  if (mount.bind?.propagation && !['private', 'rprivate'].includes(mount.bind.propagation)) {
    throw new Error(`Service ${serviceName} uses bind propagation that crosses isolation.`)
  }
  const canonical = await canonicalBindSource(source)
  if (
    managedBinds.some(
      (bind) =>
        bind.service === serviceName && bind.target === mount.target && bind.source === source
    )
  ) {
    if (
      canonical !== source ||
      !mount.read_only ||
      mount.bind?.create_host_path !== false ||
      !(await lstat(source)).isFile()
    ) {
      throw new Error(`Service ${serviceName} has an invalid managed Docker file mount.`)
    }
    return
  }
  const scopedSource = isDescendantOrEqualExact(source, cwd)
  const sourceSegments = relative(cwd, source).split(sep)
  const canonicalSegments = relative(cwd, canonical).split(sep)
  if (!scopedSource || sourceSegments.includes('.git') || canonicalSegments.includes('.git')) {
    throw new Error(`Service ${serviceName} has a bind outside workspace files: ${source}.`)
  }
  if (!isDescendantOrEqualExact(canonical, cwd)) {
    const primarySource = primaryCheckout && join(primaryCheckout, ...sourceSegments)
    if (!primarySource || canonical !== primarySource || !allowedDirs.includes(sourceSegments[0])) {
      throw new Error(`Service ${serviceName} has a bind symlink outside the workspace: ${source}.`)
    }
    mount.read_only = true
    mount.bind = { ...mount.bind, create_host_path: false }
  }
  const info = await stat(canonical).catch((error: unknown) => {
    if (!isPathAbsentError(error)) {
      throw error
    }
    return null
  })
  if (info && !info.isDirectory() && !info.isFile()) {
    throw new Error(`Service ${serviceName} binds a host socket or device: ${source}.`)
  }
  mount.source = canonical.replaceAll('$', () => '$$')
}

function isolatedPorts(ports: readonly Port[]): Port[] {
  const uniquePorts = new Map<string, Port>()
  for (const port of ports) {
    const key = `${port.target}/${port.protocol ?? 'tcp'}`
    uniquePorts.set(key, { ...port, host_ip: DOCKER_ISOLATION_BIND_IP, published: '0' })
  }
  return [...uniquePorts.values()]
}

function networkName(owner: string, name: string): string {
  const readableName = name.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 32)
  const digest = createHash('sha256').update(name).digest('hex').slice(0, 12)
  return `${owner}-net-${readableName}-${digest}`
}

export async function isolateComposeModel(
  model: ComposeModel,
  {
    workspaceRoot,
    project,
    workspaceProject: owner,
    manifest,
    networking,
    profile,
    primaryCheckout,
    prepareFiles
  }: {
    workspaceRoot: string
    project: string
    workspaceProject: string
    manifest: string
    networking?: BridgeNetworking
    profile?: ComposeProfileInputs
    primaryCheckout?: string
    prepareFiles?: (model: ComposeModel, entryIp?: string) => Promise<ManagedBind[]>
  }
): Promise<{ externalNetworks: string[]; subnets: Record<string, FixedSubnet>; entryIp?: string }> {
  const externalNetworks: string[] = []
  model.name = project
  for (const [serviceName, service] of Object.entries(model.services)) {
    delete service.container_name
    service.labels = {
      ...service.labels,
      [DOCKER_ISOLATION_OWNER_LABEL]: owner,
      [DOCKER_ISOLATION_MANIFEST_LABEL]: manifest.replaceAll('$', () => '$$')
    }
    if (service.build) {
      const digest = createHash('sha256').update(serviceName).digest('hex').slice(0, 12)
      service.image = `${project}:build-${digest}`
      service.pull_policy = 'build'
      delete service.build.tags
    }
    delete service.labels[DOCKER_ISOLATION_INGRESS_LABEL]
    if (!networking && Array.isArray(service.extra_hosts)) {
      const aliases = profile?.profile.hostAddresses?.removeAliasesWithoutIngress ?? []
      service.extra_hosts = service.extra_hosts.filter((entry) => !aliases.includes(entry))
    }
  }
  const networks = model.networks ?? {}
  for (const [key, network] of Object.entries(networks)) {
    if (network.external) {
      const name = networkName(owner, network.name)
      networks[key] = { ...network, name, external: true }
      externalNetworks.push(name)
    } else {
      network.name = `${project}_${key}`
      label(network, owner)
    }
  }
  const ingress = networking
    ? await configureComposeIngress(model, networking, profile)
    : { subnets: {} }
  const managedBinds =
    (await prepareFiles?.(model, 'entryIp' in ingress ? ingress.entryIp : undefined)) ?? []
  for (const [serviceName, service] of Object.entries(model.services)) {
    if (
      service.privileged ||
      service.devices?.length ||
      (service.network_mode &&
        service.network_mode !== 'none' &&
        !service.network_mode.startsWith('service:')) ||
      service.external_links?.length ||
      service.volumes_from?.length ||
      service.pid === 'host' ||
      service.pid?.startsWith('container:') ||
      service.ipc === 'host' ||
      service.ipc?.startsWith('container:')
    ) {
      throw new Error(`Service ${serviceName} is configured to share host or container resources.`)
    }
    await Promise.all(
      (service.volumes ?? []).map((mount) =>
        isolateMount(
          mount,
          serviceName,
          workspaceRoot,
          profile?.profile.readOnlyBindDirs ?? [],
          primaryCheckout,
          managedBinds
        )
      )
    )
  }
  for (const [key, volume] of Object.entries(model.volumes ?? {})) {
    if (
      (volume.driver && volume.driver !== 'local') ||
      Object.keys(volume.driver_opts ?? {}).length
    ) {
      throw new Error(`Volume ${key} requires a custom driver or backing store.`)
    }
    delete volume.external
    volume.name = `${project}_${key}`
    label(volume, owner)
  }
  for (const [key, network] of Object.entries(networks)) {
    if (
      (network.driver && network.driver !== 'bridge') ||
      Object.keys(network.driver_opts ?? {}).length
    ) {
      throw new Error(`Network ${key} requires a custom driver or options.`)
    }
    if (network.external) {
      networks[key] = { name: network.name, external: true }
    }
  }
  for (const resource of [
    ...Object.values(model.configs ?? {}),
    ...Object.values(model.secrets ?? {})
  ]) {
    if (resource.external) {
      throw new Error(`External Compose config or secret ${resource.name} cannot be isolated.`)
    }
  }
  for (const service of Object.values(model.services)) {
    if (service.ports) {
      service.ports = isolatedPorts(service.ports)
    }
  }
  return { externalNetworks: [...new Set(externalNetworks)], ...ingress }
}
