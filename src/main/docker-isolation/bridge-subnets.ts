import { createHash, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { isIPv4 } from 'node:net'
import { release } from 'node:os'
import { dirname } from 'node:path'
import { runProcess } from '@orca/process-host'
import { isPathAbsentError } from '../filesystem/local-file-io/filesystem-path-containment'
import { readDocker } from './docker-isolation-resources'

export type FixedSubnet = { subnet: string; gateway: string; ipRange: string }
export type BridgeLease = { subnet: string; entries: Record<string, number> }
export type BridgeLeases = Record<string, BridgeLease>
export type BridgeRequest = { network: string; entries: string[] }
export type BridgeNetworking = {
  hostGateway?: string
  allocate: (requests: BridgeRequest[]) => Promise<BridgeLeases>
}

type DockerNetwork = {
  Name: string
  IPAM: { Config?: { Subnet?: string; Gateway?: string }[] | null }
}

function ipv4Range(cidr: string): [number, number] | undefined {
  const [address, prefix = '32'] = cidr.split('/')
  const bits = Number(prefix)
  if (!isIPv4(address) || !/^\d+$/.test(prefix) || bits > 32) {
    return undefined
  }
  const size = 2 ** (32 - bits)
  const value = address.split('.').reduce((result, octet) => result * 256 + Number(octet), 0)
  const start = Math.floor(value / size) * size
  return [start, start + size - 1]
}

export function fixedSubnet(subnet: string): FixedSubnet {
  const prefix = subnet.split('.').slice(0, 3).join('.')
  return { subnet, gateway: `${prefix}.1`, ipRange: `${prefix}.128/25` }
}

export function entryAddress(subnet: string, slot: number): string {
  return subnet.replace(/0\/24$/, String(slot))
}

const POOL_SIZE = 32768 + 4096 + 256

function poolSubnet(index: number): string {
  if (index < 32768) {
    return `10.${128 + Math.floor(index / 256)}.${index % 256}.0/24`
  }
  if (index < 32768 + 4096) {
    return `172.${16 + Math.floor((index - 32768) / 256)}.${index % 256}.0/24`
  }
  return `192.168.${index % 256}.0/24`
}

export function chooseBridgeSubnet(name: string, occupied: string[]): string {
  const blocked = occupied.map(ipv4Range).filter((range) => range !== undefined)
  const start = createHash('sha256').update(name).digest().readUInt32BE() % POOL_SIZE
  for (let offset = 0; offset < POOL_SIZE; offset += 1) {
    const subnet = poolSubnet((start + offset) % POOL_SIZE)
    const [first, last] = ipv4Range(subnet)!
    if (blocked.every(([low, high]) => last < low || first > high)) {
      return subnet
    }
  }
  throw new Error('No free Docker isolation subnet is available.')
}

function overlapsSubnet(subnet: string, occupied: string[]): boolean {
  const [first, last] = ipv4Range(subnet)!
  return occupied.some((cidr) => {
    const range = ipv4Range(cidr)
    return range && first <= range[1] && last >= range[0]
  })
}

export async function supportsDirectDockerIngress(docker: string): Promise<boolean> {
  if (process.platform !== 'linux' || /microsoft/i.test(release())) {
    return false
  }
  const info = await readDocker(docker, [
    'info',
    '--format',
    '{{.OSType}}\t{{.OperatingSystem}}\t{{json .SecurityOptions}}'
  ])
  const [os, system, security] = info.split('\t')
  return (
    os === 'linux' && !/docker desktop/i.test(system ?? '') && !/rootless/i.test(security ?? '')
  )
}

async function dockerNetworks(docker: string): Promise<DockerNetwork[]> {
  const ids = await readDocker(docker, ['network', 'ls', '--quiet', '--no-trunc'])
  return ids
    ? JSON.parse(await readDocker(docker, ['network', 'inspect', ...ids.split(/\s+/)]))
    : []
}

let allocationQueue = Promise.resolve<void>(undefined)

export async function resolveBridgeNetworking(
  docker: string,
  leasesPath: string
): Promise<BridgeNetworking | undefined> {
  if (!(await supportsDirectDockerIngress(docker))) {
    return undefined
  }
  const defaultBridge = await readDocker(docker, [
    'network',
    'ls',
    '--filter',
    'name=^bridge$',
    '--format',
    '{{.Name}}'
  ])
  const hostGateway =
    defaultBridge === 'bridge'
      ? await readDocker(docker, [
          'network',
          'inspect',
          '--format',
          '{{range .IPAM.Config}}{{println .Gateway}}{{end}}',
          'bridge'
        ])
      : ''
  return {
    hostGateway: hostGateway.split(/\s+/).find(isIPv4),
    allocate(requests) {
      const operation = allocationQueue.then(() => allocateBridges(docker, leasesPath, requests))
      allocationQueue = operation.then(
        () => undefined,
        () => undefined
      )
      return operation
    }
  }
}

async function allocateBridges(
  docker: string,
  leasesPath: string,
  requests: BridgeRequest[]
): Promise<BridgeLeases> {
  if (!requests.length) {
    return {}
  }
  const [networks, routes, saved] = await Promise.all([
    dockerNetworks(docker),
    runProcess({
      program: 'ip',
      args: ['-j', '-4', 'route', 'show', 'table', 'all'],
      timeoutMs: 15_000
    }),
    readFile(leasesPath, 'utf8').catch((error: unknown) => {
      if (!isPathAbsentError(error)) {
        throw error
      }
      return '{}'
    })
  ])
  if (routes.code !== 0 || routes.timedOut) {
    throw new Error('Cannot read the Linux routing table for Docker isolation.')
  }
  const leases: BridgeLeases = JSON.parse(saved)
  const routeTable: { dst?: string }[] = JSON.parse(routes.stdout)
  const { leases: updated, requested } = planBridgeLeases(requests, networks, routeTable, leases)
  await mkdir(dirname(leasesPath), { recursive: true })
  const temporaryPath = `${leasesPath}.${randomUUID()}.tmp`
  try {
    await writeFile(temporaryPath, JSON.stringify(updated), { mode: 0o600, flag: 'wx' })
    await rename(temporaryPath, leasesPath)
  } finally {
    await unlink(temporaryPath).catch(() => undefined)
  }
  return requested
}

export function planBridgeLeases(
  requests: BridgeRequest[],
  networks: DockerNetwork[],
  routeTable: { dst?: string }[],
  saved: BridgeLeases
): { leases: BridgeLeases; requested: BridgeLeases } {
  const hostRoutes = routeTable.flatMap(({ dst }) =>
    dst && dst !== 'default' && dst !== '0.0.0.0/0' ? [dst] : []
  )
  const occupied = [
    ...hostRoutes,
    ...networks.flatMap(({ IPAM }) =>
      (IPAM.Config ?? []).flatMap(({ Subnet }) => (Subnet ? [Subnet] : []))
    )
  ]
  const leases = { ...saved }
  const result: BridgeLeases = {}
  for (const { network, entries } of requests) {
    const previous = leases[network]
    const exists = networks.some(({ Name }) => Name === network)
    const otherSubnets = Object.entries(leases).flatMap(([name, lease]) =>
      name === network ? [] : [lease.subnet]
    )
    const taken = [...occupied, ...otherSubnets]
    const subnet =
      previous && (exists || !overlapsSubnet(previous.subnet, taken))
        ? previous.subnet
        : chooseBridgeSubnet(network, taken)
    const lease = { subnet, entries: { ...previous?.entries } }
    const used = new Set(Object.values(lease.entries))
    for (const entry of entries) {
      if (lease.entries[entry] === undefined) {
        let slot = 10
        while (used.has(slot)) {
          slot += 1
        }
        if (slot >= 128) {
          throw new Error(`No free static Docker address remains in ${lease.subnet}.`)
        }
        lease.entries[entry] = slot
        used.add(slot)
      }
    }
    leases[network] = lease
    result[network] = lease
  }
  return { leases, requested: result }
}
