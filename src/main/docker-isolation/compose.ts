import { access } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { isMap, isScalar, isSeq, parseDocument, visit } from 'yaml'
import {
  describeDockerDaemonError,
  execDocker,
  type DockerExecOutcome
} from '../docker-services/docker-cli'
import { isPathAbsentError } from '../filesystem/local-file-io/filesystem-path-containment'
import {
  openLocalRegularFile,
  readLocalFileBounded
} from '../filesystem/local-file-io/local-regular-file-read'
import type { BridgeNetworking, FixedSubnet } from './bridge-subnets'
import { isolateComposeModel, type ComposeModel } from './compose-model'
import { DOCKER_ISOLATION_OWNER_LABEL } from './docker-isolation-resources'

const MAX_COMPOSE_BYTES = 8 * 1024 * 1024
const MAX_HAL_MANIFEST_BYTES = 512 * 1024
const START_TIMEOUT_MS = 300_000

export type IsolationComposeInput = {
  cwd: string
  workspaceRoot: string
  workspaceProject: string
  project: string
  manifest: string
  files: readonly string[]
  envFile?: string
}

export type ResolvedIsolatedCompose = IsolationComposeInput & {
  model: ComposeModel
  externalNetworks: string[]
  subnets: Record<string, FixedSubnet>
}

function composeBase({ cwd, project }: IsolationComposeInput): string[] {
  return ['compose', '--project-directory', cwd, '--project-name', project]
}

async function halManifestWithEnvFallback({ cwd, files, envFile }: IsolationComposeInput) {
  if (!envFile || files.length !== 1) {
    return undefined
  }
  const generated = join(cwd, 'variables.env')
  try {
    await access(generated)
    return undefined
  } catch (error) {
    if (!isPathAbsentError(error)) {
      throw error
    }
  }
  const { handle, stats } = await openLocalRegularFile(files[0])
  try {
    const raw = await readLocalFileBounded(handle, MAX_HAL_MANIFEST_BYTES, stats.size)
    const document = parseDocument(raw.toString('utf8'))
    if (document.errors.length) {
      throw new Error(`Invalid YAML in ${files[0]}: ${document.errors[0].message}`)
    }
    visit(document, {
      Pair(_key, pair) {
        if (!isScalar(pair.key) || pair.key.value !== 'env_file') {
          return
        }
        const entries = isSeq(pair.value) ? pair.value.items : [pair.value]
        for (const entry of entries) {
          const path = isMap(entry) ? entry.get('path', true) : entry
          if (
            isScalar(path) &&
            typeof path.value === 'string' &&
            resolve(cwd, path.value) === generated
          ) {
            path.value = envFile
          }
        }
      }
    })
    return document.toString()
  } finally {
    await handle.close()
  }
}

function requireSuccess(outcome: DockerExecOutcome, step: string): void {
  if (!outcome.ok) {
    const stderr = outcome.stderr
      .split(/\r?\n/)
      .filter((line) => !/\blevel=warning\b|^WARN\[/i.test(line))
      .toReversed()
      .join('\n')
    throw new Error(`${step}: ${describeDockerDaemonError({ ...outcome, stderr })}`)
  }
}

export async function resolveIsolatedCompose(
  docker: string,
  input: IsolationComposeInput,
  networking?: BridgeNetworking
): Promise<ResolvedIsolatedCompose> {
  const manifest = await halManifestWithEnvFallback(input)
  const files = manifest === undefined ? input.files : ['-']
  const config = await execDocker(
    docker,
    [
      ...composeBase(input),
      ...(input.envFile ? ['--env-file', input.envFile] : []),
      ...files.flatMap((file) => ['-f', file]),
      'config',
      '--format',
      'json'
    ],
    { cwd: input.cwd, input: manifest, maxOutputBytes: MAX_COMPOSE_BYTES }
  )
  requireSuccess(config, `Cannot resolve ${input.manifest}`)
  let model: ComposeModel
  try {
    model = JSON.parse(config.stdout)
  } catch {
    throw new Error(`Compose returned an incomplete or invalid model for ${input.manifest}.`)
  }
  const networks = await isolateComposeModel(model, { ...input, networking })
  return { ...input, model, ...networks }
}

async function inspectOwner(
  docker: string,
  resource: 'network' | 'volume',
  name: string,
  owner: string
): Promise<boolean> {
  const result = await execDocker(docker, [
    resource,
    'inspect',
    '--format',
    `{{index .Labels "${DOCKER_ISOLATION_OWNER_LABEL}"}}`,
    name
  ])
  if (
    !result.ok &&
    /no such (?:network|volume)|(?:network|volume) .+ not found/i.test(result.stderr)
  ) {
    return false
  }
  requireSuccess(result, `Cannot check Docker ${resource} ${name}`)
  if (result.stdout.trim() !== owner) {
    throw new Error(`Docker ${resource} ${name} already belongs to a different environment.`)
  }
  return true
}

async function ensureExternalNetwork(
  docker: string,
  network: string,
  owner: string,
  subnet?: FixedSubnet
): Promise<void> {
  if (await inspectNetwork(docker, network, owner, subnet)) {
    return
  }
  const created = await execDocker(docker, [
    'network',
    'create',
    '--label',
    `${DOCKER_ISOLATION_OWNER_LABEL}=${owner}`,
    ...(subnet
      ? ['--subnet', subnet.subnet, '--gateway', subnet.gateway, '--ip-range', subnet.ipRange]
      : []),
    network
  ])
  if (!created.ok && !(await inspectNetwork(docker, network, owner, subnet))) {
    requireSuccess(created, `Cannot create Docker network ${network}`)
  }
}

async function inspectNetwork(
  docker: string,
  name: string,
  owner: string,
  subnet?: FixedSubnet
): Promise<boolean> {
  const exists = await inspectOwner(docker, 'network', name, owner)
  if (!exists || !subnet) {
    return exists
  }
  const result = await execDocker(docker, [
    'network',
    'inspect',
    '--format',
    '{{json .IPAM.Config}}',
    name
  ])
  requireSuccess(result, `Cannot check Docker network addressing for ${name}`)
  const configs: { Subnet: string; Gateway: string; IPRange: string }[] = JSON.parse(result.stdout)
  if (
    !configs?.some(
      ({ Subnet, Gateway, IPRange }) =>
        Subnet === subnet.subnet && Gateway === subnet.gateway && IPRange === subnet.ipRange
    )
  ) {
    throw new Error(
      `Docker network ${name} has different addressing. Use Remove environment… in the Docker panel, then start it again.`
    )
  }
  return true
}

async function verifyProjectContainers(docker: string, project: string, owner: string) {
  const containers = await execDocker(docker, [
    'ps',
    '--all',
    '--filter',
    `label=com.docker.compose.project=${project}`,
    '--format',
    `{{json (.Label "${DOCKER_ISOLATION_OWNER_LABEL}")}}`
  ])
  requireSuccess(containers, `Cannot check Docker containers for ${project}`)
  const unexpectedOwner = containers.stdout
    .trim()
    .split(/\r?\n/)
    .some((line) => line && line !== JSON.stringify(owner))
  if (unexpectedOwner) {
    throw new Error(`Compose project ${project} already belongs to a different environment.`)
  }
}

export async function startIsolatedCompose(
  docker: string,
  resolved: ResolvedIsolatedCompose,
  beforeStart?: () => Promise<void>
) {
  const { cwd, project, workspaceProject, model, externalNetworks, subnets, manifest } = resolved
  await Promise.all([
    verifyProjectContainers(docker, project, workspaceProject),
    ...Object.values(model.volumes ?? {}).map(({ name }) =>
      inspectOwner(docker, 'volume', name, workspaceProject)
    ),
    ...Object.values(model.networks ?? {})
      .filter(({ external }) => !external)
      .map(({ name }) => inspectNetwork(docker, name, workspaceProject, subnets[name]))
  ])
  await Promise.all(
    externalNetworks.map((name) =>
      ensureExternalNetwork(docker, name, workspaceProject, subnets[name])
    )
  )
  await beforeStart?.()
  const result = await execDocker(docker, [...composeBase(resolved), '-f', '-', 'up', '--detach'], {
    cwd,
    env: { ...process.env, COMPOSE_DISABLE_ENV_FILE: '1', COMPOSE_ENV_FILES: '' },
    input: JSON.stringify(model),
    timeoutMs: START_TIMEOUT_MS
  })
  requireSuccess(result, `Cannot start ${manifest}`)
}
