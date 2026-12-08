import {
  entryAddress,
  fixedSubnet,
  type BridgeNetworking,
  type BridgeRequest,
  type FixedSubnet
} from './bridge-subnets'
import type { ComposeModel, ComposeNetwork, ComposeService } from './compose-model'
import { DOCKER_ISOLATION_INGRESS_LABEL } from './docker-isolation-resources'
import { applyProfileEnv, profileHosts, type ComposeProfileInputs } from './docker-profile-compose'

type Port = NonNullable<ComposeService['ports']>[number]
type Ingress = { networkKey: string; name: string; ports: Port[]; service: ComposeService }

function ingressPort(port: Port): boolean {
  const published = Number(port.published ?? port.target)
  return Number.isInteger(published) && published > 0 && published < 1024
}

function networkKeys(service: ComposeService): string[] {
  return service.network_mode ? [] : Object.keys(service.networks ?? { default: null })
}

function canAssignSubnet(network: ComposeNetwork): boolean {
  return !!network.external || (!network.internal && !network.ipam?.config?.length)
}

function ingressPriority(ports: Port[]): number {
  return ports.some((port) => ['80', '443'].includes(port.published ?? String(port.target))) ? 0 : 1
}

function rewriteHostAddresses(service: ComposeService, hosts: string[], address: string): void {
  const pattern = hosts.map((host) => RegExp.escape(host)).join('|')
  const reference = new RegExp(`(?<![a-z0-9_.-])(?:${pattern})(?![a-z0-9_.-])`, 'gi')
  const replace = (value: string) => value.replace(reference, address)
  if (service.environment) {
    for (const [key, value] of Object.entries(service.environment)) {
      if (typeof value === 'string') {
        service.environment[key] = replace(value)
      }
    }
  }
  for (const key of ['command', 'entrypoint'] as const) {
    const value = service[key]
    service[key] = Array.isArray(value) ? value.map(replace) : value && replace(value)
  }
  if (Array.isArray(service.extra_hosts)) {
    service.extra_hosts = service.extra_hosts.map((entry) => {
      const separator = entry.search(/[=:]/)
      return separator < 0
        ? entry
        : entry.slice(0, separator + 1) + replace(entry.slice(separator + 1))
    })
  } else if (service.extra_hosts) {
    for (const [host, value] of Object.entries(service.extra_hosts)) {
      service.extra_hosts[host] = Array.isArray(value) ? value.map(replace) : replace(value)
    }
  }
}

export async function configureComposeIngress(
  model: ComposeModel,
  networking: BridgeNetworking,
  profile?: ComposeProfileInputs
): Promise<{ subnets: Record<string, FixedSubnet>; entryIp?: string }> {
  const networks = model.networks ?? {}
  const requests = new Map<string, BridgeRequest>()
  const ingress: Ingress[] = []
  const services = Object.entries(model.services).sort(([left], [right]) =>
    left.localeCompare(right)
  )
  for (const network of Object.values(networks)) {
    if (network.external) {
      requests.set(network.name, { network: network.name, entries: [] })
    }
  }
  for (const [name, service] of services) {
    const ports = service.ports?.filter(ingressPort)
    if (!ports?.length || (service.scale ?? service.deploy?.replicas ?? 1) !== 1) {
      continue
    }
    const networkKey = networkKeys(service).find((key) => {
      const network = networks[key]
      return (
        network &&
        canAssignSubnet(network) &&
        services.every(([, peer]) => !peer.networks?.[key]?.ipv4_address)
      )
    })
    if (networkKey === undefined) {
      continue
    }
    ingress.push({ networkKey, name, ports, service })
  }
  ingress.sort((left, right) => ingressPriority(left.ports) - ingressPriority(right.ports))
  for (const { networkKey, name } of ingress) {
    const { name: network } = networks[networkKey]
    const request = requests.get(network) ?? { network, entries: [] }
    request.entries.push(`${model.name}/${name}`)
    requests.set(network, request)
  }
  const leases = await networking.allocate([...requests.values()])
  const subnets = Object.fromEntries(
    Object.entries(leases).map(([name, lease]) => [name, fixedSubnet(lease.subnet)])
  )
  for (const network of Object.values(networks)) {
    const subnet = subnets[network.name]
    if (subnet && !network.external) {
      network.ipam = {
        ...network.ipam,
        config: [{ subnet: subnet.subnet, gateway: subnet.gateway, ip_range: subnet.ipRange }]
      }
    }
  }
  const primary = new Map<string, string>()
  let entryIp: string | undefined
  for (const { networkKey, name, ports, service } of ingress) {
    const network = networks[networkKey].name
    const lease = leases[network]
    const ip = entryAddress(lease.subnet, lease.entries[`${model.name}/${name}`])
    entryIp ??= ip
    service.networks = {
      ...(service.networks ?? { default: null }),
      [networkKey]: { ...service.networks?.[networkKey], ipv4_address: ip }
    }
    service.ports = service.ports?.filter((port) => !ports.includes(port))
    service.labels = {
      ...service.labels,
      [DOCKER_ISOLATION_INGRESS_LABEL]: JSON.stringify({
        ip,
        network,
        ports: ports.map(({ target, published, protocol }) => ({
          target,
          protocol: protocol ?? 'tcp',
          scheme:
            published === '443' || target === 443
              ? 'https'
              : published === '80' || target === 80
                ? 'http'
                : undefined
        }))
      })
    }
    if (!primary.has(network)) {
      primary.set(network, ip)
    }
  }

  // Other Compose stacks can use the same declared external network.
  for (const [name, { subnet, entries }] of Object.entries(leases)) {
    const sharedSlot = Object.entries(entries).find(
      ([key]) => !key.startsWith(`${model.name}/`)
    )?.[1]
    if (!primary.has(name) && sharedSlot !== undefined) {
      primary.set(name, entryAddress(subnet, sharedSlot))
    }
  }
  const hosts = [
    'host-gateway',
    'host.docker.internal',
    ...(networking.hostGateway ? [networking.hostGateway] : []),
    ...(profile?.hostAddresses ?? []),
    ...(profile
      ? profileHosts(
          profile.profile,
          services.flatMap(([, service]) => (service.environment ? [service.environment] : []))
        )
      : [])
  ]
  const uniqueHosts = [...new Set(hosts)]
  for (const [, service] of services) {
    const address = networkKeys(service)
      .map((key) => primary.get(networks[key]?.name))
      .find(Boolean)
    if (address) {
      rewriteHostAddresses(service, uniqueHosts, address)
      if (profile) {
        applyProfileEnv(service, profile.profile, address)
      }
    }
  }
  return { subnets, entryIp: entryIp ?? primary.values().next().value }
}
