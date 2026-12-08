import { isIPv4 } from 'node:net'
import { z } from 'zod'
import type {
  DockerIsolationIngress,
  DockerIsolationPort
} from '../../shared/docker-isolation/docker-isolation-contract'
import {
  describeDockerDaemonError,
  execDocker,
  resolveDockerBinary
} from '../docker-services/docker-cli'

export const DOCKER_ISOLATION_OWNER_LABEL = 'app.orcabrains.docker-isolation'
export const DOCKER_ISOLATION_MANIFEST_LABEL = 'app.orcabrains.docker-isolation.manifest'
export const DOCKER_ISOLATION_INGRESS_LABEL = 'app.orcabrains.docker-isolation.ingress'
export const DOCKER_ISOLATION_BIND_IP = '127.0.0.1'

type IsolationContainer = {
  id: string
  manifest: string
  project: string
  service: string
  state: string
}

const containerFormat = [
  '{{.ID}}',
  `{{.Label "${DOCKER_ISOLATION_MANIFEST_LABEL}"}}`,
  '{{.Label "com.docker.compose.project"}}',
  '{{.Label "com.docker.compose.service"}}',
  '{{.State}}'
].join('\t')
const dockerId = /^[a-f0-9]{12,64}$/
const dockerPortBindings = z.lazy(() =>
  z
    .record(
      z.string(),
      z.array(z.object({ HostIp: z.string(), HostPort: z.string().regex(/^\d+$/) })).nullable()
    )
    .nullable()
)

const dockerIngress = z.lazy(() =>
  z.object({
    ip: z.string().refine(isIPv4),
    network: z.string(),
    ports: z.array(
      z.object({
        target: z.number().int().min(1).max(65535),
        protocol: z.enum(['tcp', 'udp', 'sctp']),
        scheme: z.enum(['http', 'https']).optional()
      })
    )
  })
)

export async function readDocker(
  docker: string,
  args: string[],
  timeoutMs?: number
): Promise<string> {
  const outcome = await execDocker(docker, args, { timeoutMs })
  if (!outcome.ok) {
    throw new Error(describeDockerDaemonError(outcome))
  }
  return outcome.stdout.trim()
}

export async function resolveLocalIsolationDocker(): Promise<string> {
  const docker = await resolveDockerBinary()
  if (!docker) {
    throw new Error('Docker CLI was not found.')
  }
  const configuredHost = !process.env.DOCKER_CONTEXT && process.env.DOCKER_HOST
  const host =
    configuredHost ||
    (await readDocker(docker, ['context', 'inspect', '--format', '{{.Endpoints.docker.Host}}']))
  if (!/^(?:unix|npipe):\/\//.test(host)) {
    throw new Error('Docker isolation requires a local Docker socket.')
  }
  return docker
}

export async function listIsolationContainers(
  docker: string,
  owner: string
): Promise<IsolationContainer[]> {
  const rows = await readDocker(docker, [
    'ps',
    '--all',
    '--no-trunc',
    '--filter',
    `label=${DOCKER_ISOLATION_OWNER_LABEL}=${owner}`,
    '--format',
    containerFormat
  ])
  return rows.split(/\r?\n/).flatMap((row) => {
    const [id, manifest, project, service, state] = row.trimEnd().split('\t')
    return dockerId.test(id) && project?.startsWith(`${owner}-`)
      ? [{ id, manifest, project, service, state }]
      : []
  })
}

export async function inspectIsolationEndpoints(
  docker: string,
  containers: IsolationContainer[]
): Promise<{ ports: DockerIsolationPort[]; ingress: DockerIsolationIngress[] }> {
  const active = containers.filter(({ state }) => state === 'running')
  if (active.length === 0) {
    return { ports: [], ingress: [] }
  }
  const services = new Map(active.map(({ id, service }) => [id, service]))
  const result = await readDocker(docker, [
    'container',
    'inspect',
    '--format',
    [
      '{{.Id}}',
      '{{json .NetworkSettings.Ports}}',
      '{{json .NetworkSettings.Networks}}',
      `{{index .Config.Labels "${DOCKER_ISOLATION_INGRESS_LABEL}"}}`
    ].join('\t'),
    ...services.keys()
  ])
  const ports: DockerIsolationPort[] = []
  const ingress: DockerIsolationIngress[] = []
  for (const line of result.split(/\r?\n/)) {
    const [id, json, networkJson, ingressLabel] = line.split('\t')
    const service = services.get(id)
    if (!service || !json) {
      continue
    }
    if (ingressLabel && networkJson) {
      const configured = parseIngressLabel(ingressLabel)
      const networks: Record<string, { IPAddress: string }> | null = JSON.parse(networkJson)
      if (configured && networks?.[configured.network]?.IPAddress === configured.ip) {
        for (const { target, protocol, scheme } of configured.ports) {
          const origin =
            scheme && protocol === 'tcp'
              ? new URL(`${scheme}://${configured.ip}:${target}`)
              : undefined
          ingress.push({ service, ip: configured.ip, target, protocol, url: origin?.href })
        }
      }
    }
    const bindings = dockerPortBindings.parse(JSON.parse(json))
    for (const [key, addresses] of Object.entries(bindings ?? {})) {
      const [target, protocol] = key.split('/')
      for (const address of addresses ?? []) {
        if (address.HostIp === DOCKER_ISOLATION_BIND_IP) {
          ports.push({
            service,
            target: Number(target),
            published: Number(address.HostPort),
            protocol
          })
        }
      }
    }
  }
  const compare = (
    left: { service: string; target: number },
    right: { service: string; target: number }
  ) => left.service.localeCompare(right.service) || left.target - right.target
  return { ports: ports.sort(compare), ingress: ingress.sort(compare) }
}

function parseIngressLabel(value: string) {
  try {
    return dockerIngress.safeParse(JSON.parse(value)).data
  } catch {
    return undefined
  }
}

export async function removeIsolationContainers(
  docker: string,
  containers: IsolationContainer[]
): Promise<void> {
  const running = containers
    .filter(({ state }) => ['running', 'paused', 'restarting'].includes(state))
    .map(({ id }) => id)
  if (running.length > 0) {
    await readDocker(docker, ['container', 'stop', ...running], 180_000)
  }
  const ids = containers.map(({ id }) => id)
  if (ids.length > 0) {
    await readDocker(docker, ['container', 'rm', ...ids])
  }
}

export async function pruneIsolationNetworks(
  docker: string,
  owner: string,
  stackProject?: string
): Promise<void> {
  const result = await readDocker(docker, [
    'network',
    'ls',
    '--no-trunc',
    '--filter',
    `label=${DOCKER_ISOLATION_OWNER_LABEL}=${owner}`,
    '--format',
    '{{.ID}}'
  ])
  const ids = result.split(/\r?\n/).filter((id) => dockerId.test(id))
  if (ids.length === 0) {
    return
  }
  const rows = await readDocker(docker, [
    'network',
    'inspect',
    '--format',
    '{{.Id}}\t{{len .Containers}}\t{{index .Labels "com.docker.compose.project"}}',
    ...ids
  ])
  const removable = rows.split(/\r?\n/).flatMap((row) => {
    const [id, attached, project] = row.split('\t')
    return ids.includes(id) && attached === '0' && (!stackProject || project === stackProject)
      ? [id]
      : []
  })
  if (removable.length > 0) {
    await readDocker(docker, ['network', 'rm', ...removable])
  }
}
