import { mkdir, realpath, rmdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { app, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import type {
  DockerIsolationStatus,
  DockerIsolationTarget,
  DockerSeedSelection
} from '../../shared/docker-isolation/docker-isolation-contract'
import { splitWorktreeIdForFilesystem } from '../../shared/worktree/id'
import { COMPOSE_SERVICE_NAME_PATTERN } from '../../shared/docker-services/docker-services-contract'
import { isGitRepoKind } from '../../shared/repository/repo-kind'
import { authorizeWorkspaceRoot } from '../docker-services/docker-workspace-authorization'
import { listWorktreeGraph } from '../git/worktrees/catalog/worktree-scan-cache'
import { hasRemoteFilesystemOwner } from '../ipc/filesystem/access/remote-filesystem-owner'
import type { IpcHandleRegistrar } from '../ipc/lazy-ipc-handle-group'
import { isTrustedUIRenderer } from '../ipc/ui'
import type { Store } from '../persistence/loading-store/store'
import { resolveBridgeNetworking, supportsDirectDockerIngress } from './bridge-subnets'
import { resolveIsolatedCompose, startIsolatedCompose } from './compose'
import { seedContainerId } from './docker-seed-sources'
import { generateVolumeSeed, listVolumeSeeds, restoreVolumeSeeds } from './docker-volume-seeds'
import {
  DOCKER_ISOLATION_BIND_IP,
  inspectIsolationEndpoints,
  listIsolationContainers,
  pruneIsolationNetworks,
  readDocker,
  removeIsolationContainers,
  resolveLocalIsolationDocker
} from './docker-isolation-resources'
import {
  discoverIsolationManifests,
  isolationStackProject,
  isolationWorkspaceProject
} from './workspace-manifests'

const targetSchema = z.lazy(() =>
  z.object({
    worktreeId: z.string().min(1).max(8192),
    worktreePath: z.string().min(1).max(8192)
  })
)
const enabledSchema = z.lazy(() => targetSchema.unwrap().extend({ enabled: z.boolean() }))
const runSchema = z.lazy(() => {
  const id = z.string().regex(/^[a-f0-9]{24}$/)
  const service = z.string().max(256).regex(COMPOSE_SERVICE_NAME_PATTERN).optional()
  return targetSchema.unwrap().extend({
    file: z.string().min(1).max(8192),
    action: z.enum(['up', 'down']),
    seeds: z.array(z.object({ id, service })).max(128).optional(),
    seedId: id.optional(),
    seedService: service
  })
})
const generateSeedSchema = z.lazy(() =>
  targetSchema.unwrap().extend({
    containerId: z.string().regex(seedContainerId),
    targets: z.array(z.string().min(1).max(8192)).min(1).max(128),
    expectedRunning: z.boolean()
  })
)

async function authorizeTarget(
  event: IpcMainInvokeEvent,
  store: Store,
  target: DockerIsolationTarget
) {
  if (!isTrustedUIRenderer(event.sender) || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('Docker isolation is available from the main Orca window.')
  }
  const root = await authorizeWorkspaceRoot(store, target.worktreeId, target.worktreePath)
  const repoId = splitWorktreeIdForFilesystem(target.worktreeId)?.repoId
  const repo = store.getRepos().find((candidate) => candidate.id === repoId)
  const registeredCheckout =
    repo && !hasRemoteFilesystemOwner(repo)
      ? await realpath(repo.path).catch(() => undefined)
      : undefined
  const gitCheckout = repo && isGitRepoKind(repo) ? registeredCheckout : undefined
  const main = gitCheckout
    ? (await listWorktreeGraph(gitCheckout)).find(({ isMainWorktree }) => isMainWorktree)
    : undefined
  const primaryCheckout = main
    ? await realpath(main.path).catch(() => undefined)
    : registeredCheckout
  const project = isolationWorkspaceProject(root, target.worktreeId)
  const storageRoot = join(app.getPath('userData'), 'docker-isolation')
  return {
    root,
    primaryCheckout,
    primary: !!gitCheckout && primaryCheckout === root,
    hal: (await stat(join(root, '.hal.json')).catch(() => undefined))?.isFile() ?? false,
    project,
    marker: join(storageRoot, project),
    leases: join(storageRoot, 'bridge-leases.json'),
    seeds: join(
      storageRoot,
      'seeds',
      isolationWorkspaceProject(registeredCheckout ?? root, repoId ?? target.worktreeId)
    )
  }
}

type IsolationWorkspace = Awaited<ReturnType<typeof authorizeTarget>>
const inFlight = new Set<string>()

async function changeWorkspace(
  workspace: IsolationWorkspace,
  action: () => Promise<DockerIsolationStatus>
): Promise<DockerIsolationStatus> {
  if (inFlight.has(workspace.project)) {
    throw new Error('A Docker operation is already running for this workspace.')
  }
  inFlight.add(workspace.project)
  try {
    return await action()
  } finally {
    inFlight.delete(workspace.project)
  }
}

async function getEnabled(workspace: IsolationWorkspace): Promise<boolean> {
  return (await stat(workspace.marker).catch(() => undefined))?.isDirectory() ?? false
}

async function readStatus(workspace: IsolationWorkspace): Promise<DockerIsolationStatus> {
  const [enabled, manifests] = await Promise.all([
    getEnabled(workspace),
    discoverIsolationManifests(workspace.root, workspace.primaryCheckout)
  ])
  const status: DockerIsolationStatus = {
    primary: workspace.primary,
    enabled,
    supported: true,
    project: workspace.project,
    bindIp: DOCKER_ISOLATION_BIND_IP,
    running: false,
    composeFiles: manifests.map(({ file }) => file),
    activeFiles: [],
    hal: workspace.hal,
    ports: [],
    ingress: [],
    usesLoopbackFallback: false
  }
  try {
    const docker = await resolveLocalIsolationDocker()
    const [containers, , directIngress] = await Promise.all([
      listIsolationContainers(docker, workspace.project),
      readDocker(docker, ['compose', 'version']),
      enabled && !workspace.primary ? supportsDirectDockerIngress(docker) : true
    ])
    status.running = containers.some(({ state }) => state === 'running')
    status.activeFiles = [...new Set(containers.map(({ manifest }) => manifest).filter(Boolean))]
    Object.assign(status, await inspectIsolationEndpoints(docker, containers))
    status.usesLoopbackFallback = !directIngress
  } catch (error) {
    status.supported = false
    status.reason = error instanceof Error ? error.message : String(error)
  }
  return status
}

async function runStack(
  workspace: IsolationWorkspace,
  file: string,
  action: 'up' | 'down',
  seeds: DockerSeedSelection[]
): Promise<void> {
  if (workspace.primary && action === 'up') {
    throw new Error('The primary checkout uses the shared Docker environment.')
  }
  const docker = await resolveLocalIsolationDocker()
  const project = isolationStackProject(workspace.project, file)
  const containers = await listIsolationContainers(docker, workspace.project)
  if (action === 'down') {
    await removeIsolationContainers(
      docker,
      containers.filter((container) => container.project === project)
    )
    const remaining = await listIsolationContainers(docker, workspace.project)
    await pruneIsolationNetworks(docker, workspace.project, remaining.length ? project : undefined)
    return
  }

  if (!(await getEnabled(workspace))) {
    throw new Error('Enable Docker isolation for this workspace first.')
  }
  const manifests = await discoverIsolationManifests(workspace.root, workspace.primaryCheckout)
  const manifest = manifests.find((candidate) => candidate.file === file)
  if (!manifest) {
    throw new Error('The Compose manifest was not found in this workspace.')
  }
  const paired = /^(.*docker-)(development|project)(\.ya?ml)$/i.exec(file)
  if (paired) {
    const counterpart = `${paired[1]}${paired[2].toLowerCase() === 'development' ? 'project' : 'development'}${paired[3]}`
    if (containers.some((container) => container.manifest === counterpart)) {
      throw new Error(`Stop ${counterpart} before starting ${file}.`)
    }
  }
  const paths = workspace.hal
    ? ['variables.env', '.variables.env'].map((name) => join(manifest.cwd, name))
    : []
  const [available, networking] = await Promise.all([
    Promise.all(
      paths.map((path) =>
        stat(path).then(
          (info) => info.isFile(),
          () => false
        )
      )
    ),
    resolveBridgeNetworking(docker, workspace.leases)
  ])
  const model = await resolveIsolatedCompose(
    docker,
    {
      cwd: manifest.cwd,
      workspaceRoot: workspace.root,
      project,
      workspaceProject: workspace.project,
      files: manifest.files,
      manifest: file,
      envFile: paths[available.indexOf(true)]
    },
    networking
  )
  await startIsolatedCompose(
    docker,
    model,
    seeds.length ? () => restoreVolumeSeeds(docker, workspace.seeds, seeds, model) : undefined
  )
}

export function registerDockerIsolationHandlers(store: Store, ipc: IpcHandleRegistrar): void {
  ipc.handle('dockerIsolation:get', async (event, input: unknown) => {
    const target = targetSchema.parse(input)
    return readStatus(await authorizeTarget(event, store, target))
  })
  ipc.handle('dockerIsolation:setEnabled', async (event, input: unknown) => {
    const { enabled, ...target } = enabledSchema.parse(input)
    const workspace = await authorizeTarget(event, store, target)
    return changeWorkspace(workspace, async () => {
      if (enabled) {
        if (workspace.primary) {
          throw new Error('The primary checkout uses the shared Docker environment.')
        }
        await mkdir(workspace.marker, { recursive: true })
      } else if (await getEnabled(workspace)) {
        const docker = await resolveLocalIsolationDocker()
        if ((await listIsolationContainers(docker, workspace.project)).length) {
          throw new Error('Stop the isolated Docker containers before disabling isolation.')
        }
        await rmdir(workspace.marker)
      }
      return readStatus(workspace)
    })
  })
  ipc.handle('dockerIsolation:run', async (event, input: unknown) => {
    const { action, file, seeds, seedId, seedService, ...target } = runSchema.parse(input)
    const workspace = await authorizeTarget(event, store, target)
    return changeWorkspace(workspace, async () => {
      await runStack(
        workspace,
        file,
        action,
        seeds ?? (seedId ? [{ id: seedId, service: seedService }] : [])
      )
      return readStatus(workspace)
    })
  })
  ipc.handle('dockerIsolation:listSeeds', async (event, input: unknown) => {
    const workspace = await authorizeTarget(event, store, targetSchema.parse(input))
    return listVolumeSeeds(
      await resolveLocalIsolationDocker(),
      workspace.seeds,
      workspace.primaryCheckout
    )
  })
  ipc.handle('dockerIsolation:generateSeed', async (event, input: unknown) => {
    const { containerId, targets, expectedRunning, ...target } = generateSeedSchema.parse(input)
    const workspace = await authorizeTarget(event, store, target)
    return generateVolumeSeed(await resolveLocalIsolationDocker(), workspace.seeds, {
      containerId,
      targets,
      expectedRunning
    })
  })
  ipc.handle('dockerIsolation:cleanup', async (event, input: unknown) => {
    const target = targetSchema.parse(input)
    const workspace = await authorizeTarget(event, store, target)
    return changeWorkspace(workspace, async () => {
      const docker = await resolveLocalIsolationDocker()
      await removeIsolationContainers(
        docker,
        await listIsolationContainers(docker, workspace.project)
      )
      await pruneIsolationNetworks(docker, workspace.project)
      if (workspace.primary && (await getEnabled(workspace))) {
        await rmdir(workspace.marker)
      }
      return readStatus(workspace)
    })
  })
}
