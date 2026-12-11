import { isIP } from 'node:net'

export const IP_COMMAND = '/usr/bin/ip'
export const ROUTE_PROTOCOL = '242'

function addressFamily(address) {
  return typeof address === 'string' && !address.includes('%') ? isIP(address) : 0
}

export function parseDestination(input) {
  if (typeof input !== 'string' || input.length > 64) {
    return null
  }
  const [address, suffix, ...extra] = input.trim().split('/')
  const family = addressFamily(address)
  const bits = family === 4 ? 32 : 128
  if (!family || extra.length || (suffix !== undefined && !/^[1-9][0-9]{0,2}$/.test(suffix))) {
    return null
  }
  const prefix = suffix === undefined ? bits : Number(suffix)
  if (prefix > bits) {
    return null
  }
  const units = family === 4 ? address.split('.').map(Number) : ipv6Units(address)
  const unitBits = family === 4 ? 8 : 16
  const masked = units.map((unit, index) => {
    const hostBits = Math.min(unitBits, Math.max(0, (index + 1) * unitBits - prefix))
    return (unit >> hostBits) << hostBits
  })
  const network =
    family === 4
      ? masked.join('.')
      : canonicalIpv6(masked.map((unit) => unit.toString(16)).join(':'))
  return { family, destination: prefix === bits ? network : `${network}/${prefix}` }
}

function canonicalIpv6(address) {
  return new URL(`http://[${address}]/`).hostname.slice(1, -1)
}

function ipv6Units(address) {
  const [left, right] = canonicalIpv6(address).split('::')
  const head = left ? left.split(':') : []
  const tail = right ? right.split(':') : []
  return [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail].map((unit) =>
    Number.parseInt(unit, 16)
  )
}

function validDevice(device) {
  return (
    typeof device === 'string' &&
    device.length > 0 &&
    device.length <= 15 &&
    !device.startsWith('-') &&
    !/[^\w.:-]/.test(device)
  )
}

export function physicalDefault(routes, links, family) {
  const interfaces = new Set(
    links
      .filter(
        (link) =>
          link.link_type === 'ether' &&
          link.flags?.includes('UP') &&
          !['tun', 'wireguard'].includes(link.linkinfo?.info_kind)
      )
      .map((link) => link.ifname)
  )
  return routes
    .filter(
      (route) =>
        route.dst === 'default' &&
        addressFamily(route.gateway) === family &&
        validDevice(route.dev) &&
        !route.dev.startsWith('ppp') &&
        interfaces.has(route.dev) &&
        !route.flags?.includes('linkdown') &&
        !route.flags?.includes('dead')
    )
    .sort((a, b) => (a.metric ?? 0) - (b.metric ?? 0))[0]
}

export function ownedRoutes(routes) {
  return routes.filter((route) => String(route.protocol) === ROUTE_PROTOCOL)
}

export function planApply(destinations, tables, links) {
  const defaults = new Map()
  return destinations.map((value) => {
    const parsed = parseDestination(value)
    if (!parsed) {
      throw new Error('Informe um IPv4, IPv6 ou CIDR válido com prefixo maior que zero.')
    }
    const { family, destination } = parsed
    const routes = tables[family]
    if (!defaults.has(family)) {
      const route = physicalDefault(routes, links, family)
      if (!route) {
        throw new Error(`Nenhuma rota padrão IPv${family} com gateway físico disponível.`)
      }
      defaults.set(family, route)
    }
    const existing = routes.filter(
      (route) => parseDestination(route.dst)?.destination === destination
    )
    if (existing.some((route) => String(route.protocol) !== ROUTE_PROTOCOL)) {
      throw new Error(`Já existe uma rota para ${destination} fora do controle do plugin.`)
    }
    const { gateway, dev } = defaults.get(family)
    return routeArgs(
      family,
      existing.length ? 'replace' : 'add',
      destination,
      gateway,
      dev,
      existing[0]?.metric
    )
  })
}

export function planRemove(tables, destination) {
  const parsed = parseDestination(destination)
  if (!parsed) {
    throw new Error('Informe um destino de rota válido.')
  }
  const { family } = parsed
  return ownedRoutes(tables[family])
    .filter((route) => parseDestination(route.dst)?.destination === parsed.destination)
    .map((route) => {
      if (addressFamily(route.gateway) !== family || !validDevice(route.dev)) {
        throw new Error('Há uma rota de exceção cujo destino, gateway ou interface é inválido.')
      }
      return routeArgs(family, 'del', parsed.destination, route.gateway, route.dev, route.metric)
    })
}

function routeArgs(family, action, destination, gateway, device, metric) {
  const args = [
    `-${family}`,
    'route',
    action,
    destination,
    'via',
    gateway,
    'dev',
    device,
    'table',
    'main',
    'proto',
    ROUTE_PROTOCOL
  ]
  if (Number.isInteger(metric) && metric >= 0) {
    args.push('metric', String(metric))
  }
  return args
}

export function routeCommand(commands) {
  const command = commands
    .map((args) => `/usr/bin/sudo -- ${IP_COMMAND} ${args.join(' ')}`)
    .join(' && ')
  if (command.length > 4096) {
    throw new Error('O comando excede o limite do terminal do Orca.')
  }
  return command
}
