import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import {
  describeDockerDaemonError,
  execDocker,
  type DockerExecOutcome
} from '../docker-services/docker-cli'
import type { BridgeNetworking, FixedSubnet } from './bridge-subnets'
import { isolateComposeModel, type ComposeModel } from './compose-model'
import { prepareBindDirectories, type relativeDirectoryBinds } from './compose-bind-mounts'
import {
  remapComposeEnvFile,
  renderEffectiveEnv,
  type ComposeProfileInputs
} from './docker-profile-compose'
import { resolveFileVariables } from './docker-managed-file-env'
import { prepareManagedFiles, type ProfileGeneratedFiles } from './docker-managed-files'
import { writeDockerProfileFile } from './docker-profile-files'
import { DOCKER_ISOLATION_OWNER_LABEL } from './docker-isolation-resources'

const MAX_COMPOSE_BYTES = 8 * 1024 * 1024
const START_TIMEOUT_MS = 300_000

export type IsolationComposeInput = {
  cwd: string
  workspaceRoot: string
  workspaceProject: string
  project: string
  manifest: string
  files: readonly string[]
  profile?: ComposeProfileInputs
  profileStorage?: string
  managedFilesStorage?: string
  generatedFiles?: ProfileGeneratedFiles
  primaryCheckout?: string
}

export type ResolvedIsolatedCompose = IsolationComposeInput & {
  model: ComposeModel
  externalNetworks: string[]
  subnets: Record<string, FixedSubnet>
  entryIp?: string
  effectiveEnv?: string
  directoryBinds?: ReturnType<typeof relativeDirectoryBinds>
}

function composeBase({ cwd, project }: IsolationComposeInput): string[] {
  return ['compose', '--project-directory', cwd, '--project-name', project]
}

async function prepareComposeInputs(input: IsolationComposeInput, staging?: string) {
  const { profile, files, cwd } = input
  const rule = profile?.profile.env
  if (!staging || profile?.source === undefined) {
    return { files }
  }
  const envFile = join(staging, 'source.env')
  await writeDockerProfileFile(envFile, profile.source)
  if (!rule) {
    return { files, envFile }
  }
  const remapped = await Promise.all(
    files.map((file) => remapComposeEnvFile(file, cwd, rule.composeFile, envFile))
  )
  if (remapped.length === 1) {
    return { files: ['-'], envFile, stdin: remapped[0] }
  }
  const staged = await Promise.all(
    remapped.map(async (contents, index) => {
      const file = join(staging, `compose-${index}.yaml`)
      await writeDockerProfileFile(file, contents)
      return file
    })
  )
  return { files: staged, envFile }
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

async function readComposeConfig(docker: string, input: IsolationComposeInput, staging?: string) {
  const { files, envFile, stdin } = await prepareComposeInputs(input, staging)
  return execDocker(
    docker,
    [
      ...composeBase(input),
      ...(envFile ? ['--env-file', envFile] : []),
      ...files.flatMap((file) => ['-f', file]),
      'config',
      '--no-path-resolution',
      '--format',
      'json'
    ],
    { cwd: input.cwd, input: stdin, maxOutputBytes: MAX_COMPOSE_BYTES }
  )
}

function modelFromConfig(config: DockerExecOutcome, manifest: string): ComposeModel {
  requireSuccess(config, `Cannot resolve ${manifest}`)
  try {
    return JSON.parse(config.stdout)
  } catch {
    throw new Error(`Compose returned an incomplete or invalid model for ${manifest}.`)
  }
}

function composeGeneratedFiles(input: IsolationComposeInput): ProfileGeneratedFiles {
  const files = new Map(Object.entries(input.profile?.profile.generatedFiles ?? {}))
  for (const [service, entries] of Object.entries(input.generatedFiles ?? {})) {
    files.set(service, [...(files.get(service) ?? []), ...entries])
  }
  return Object.fromEntries(files)
}

export async function resolveIsolatedCompose(
  docker: string,
  input: IsolationComposeInput,
  networking?: BridgeNetworking
): Promise<ResolvedIsolatedCompose> {
  const { profile, profileStorage } = input
  const definitions = composeGeneratedFiles(input)
  const hasGeneratedFiles = !!Object.keys(definitions).length
  const storage = input.managedFilesStorage ?? profileStorage
  if (hasGeneratedFiles && !profileStorage) {
    throw new Error('Docker profile files require private workspace storage.')
  }
  let staging: string | undefined
  if (profileStorage && (profile?.source !== undefined || hasGeneratedFiles)) {
    await mkdir(profileStorage, { recursive: true, mode: 0o700 })
    staging = await mkdtemp(join(profileStorage, 'config-'))
  }
  let generation: string | undefined
  try {
    const model = modelFromConfig(await readComposeConfig(docker, input, staging), input.manifest)
    const prepareFiles =
      hasGeneratedFiles && staging && storage
        ? async (resolved: ComposeModel, entryIp?: string) => {
            const env = profile && renderEffectiveEnv(profile, entryIp)
            const result = await prepareManagedFiles(
              resolved,
              input.workspaceRoot,
              storage,
              input.project,
              definitions,
              (keys) =>
                resolveFileVariables(docker, composeBase(input), input.cwd, staging, env, keys)
            )
            generation = result.directory
            return result.binds
          }
        : undefined
    const networks = await isolateComposeModel(model, { ...input, networking, prepareFiles })
    const effectiveEnv = profile && renderEffectiveEnv(profile, networks.entryIp)
    if (effectiveEnv !== undefined && profileStorage) {
      await writeDockerProfileFile(join(profileStorage, 'effective.env'), effectiveEnv)
    }
    return { ...input, model, ...networks, effectiveEnv }
  } catch (error) {
    if (generation) {
      await rm(generation, { recursive: true, force: true })
    }
    throw error
  } finally {
    if (staging) {
      await rm(staging, { recursive: true, force: true })
    }
  }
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
  await prepareBindDirectories(resolved.workspaceRoot, resolved.directoryBinds ?? [])
  await beforeStart?.()
  const result = await execDocker(docker, [...composeBase(resolved), '-f', '-', 'up', '--detach'], {
    cwd,
    env: { ...process.env, COMPOSE_DISABLE_ENV_FILE: '1', COMPOSE_ENV_FILES: '' },
    input: JSON.stringify(model),
    timeoutMs: START_TIMEOUT_MS
  })
  requireSuccess(result, `Cannot start ${manifest}`)
}
