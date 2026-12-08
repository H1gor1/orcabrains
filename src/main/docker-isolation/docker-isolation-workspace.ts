import { realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { app, type IpcMainInvokeEvent } from 'electron'
import type {
  DockerIsolationStatus,
  DockerIsolationTarget,
  DockerSeedSelection
} from '../../shared/docker-isolation/docker-isolation-contract'
import { splitWorktreeIdForFilesystem } from '../../shared/worktree/id'
import { isGitRepoKind } from '../../shared/repository/repo-kind'
import { authorizeWorkspaceRoot } from '../docker-services/docker-workspace-authorization'
import { listWorktreeGraph } from '../git/worktrees/catalog/worktree-scan-cache'
import { hasRemoteFilesystemOwner } from '../ipc/filesystem/access/remote-filesystem-owner'
import { isTrustedUIRenderer } from '../ipc/ui'
import type { Store } from '../persistence/loading-store/store'
import { resolveBridgeNetworking, supportsDirectDockerIngress } from './bridge-subnets'
import { resolveIsolatedCompose, startIsolatedCompose } from './compose'
import { restoreVolumeSeeds } from './docker-volume-seeds'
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

import { removeManagedFiles } from './docker-managed-files'
import { availableProfileActions } from './docker-profile-actions'
import {
  appendDatabaseEnv,
  buildDatabaseCompose,
  readDatabaseSelection
} from './docker-profile-databases'
import { writeDockerProfileFile } from './docker-profile-files'
import type { DockerProjectProfile } from './docker-profile-schema'
import { readComposeProfileInputs } from './docker-profile-compose'
import { readProfileHealth, resetProfileHealth } from './docker-profile-health'
import { readGeneratedIdeEnv, syncIdeEnv } from './docker-profile-ide-env'
import { loadDockerProfiles, profileSettingsPath } from './docker-profile-store'

export async function authorizeTarget(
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
  const repositoryProject = isolationWorkspaceProject(
    registeredCheckout ?? root,
    repoId ?? target.worktreeId
  )
  return {
    root,
    primaryCheckout,
    primary: !!gitCheckout && primaryCheckout === root,
    git: !!gitCheckout,
    project,
    marker: join(storageRoot, project),
    leases: join(storageRoot, 'bridge-leases.json'),
    seeds: join(storageRoot, 'seeds', repositoryProject),
    profileSettings: profileSettingsPath(storageRoot, repositoryProject),
    profileStorage: join(storageRoot, 'effective', project)
  }
}

export type IsolationWorkspace = Awaited<ReturnType<typeof authorizeTarget>>
const inFlight = new Set<string>()

export async function changeWorkspace(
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

export async function getEnabled(workspace: IsolationWorkspace): Promise<boolean> {
  return (await stat(workspace.marker).catch(() => undefined))?.isDirectory() ?? false
}

export async function workspaceManifests(
  workspace: IsolationWorkspace,
  profile?: DockerProjectProfile
) {
  const manifests = await discoverIsolationManifests(
    workspace.root,
    workspace.primaryCheckout,
    profile
  )
  const rule = profile?.databases
  if (!profile || !rule || manifests.some(({ file }) => file === rule.manifest)) {
    return { manifests }
  }
  let selected = await readDatabaseSelection(workspace.profileStorage, profile.id)
  let generated: ReturnType<typeof buildDatabaseCompose> | undefined
  if (selected.length) {
    try {
      generated = buildDatabaseCompose(rule, selected)
    } catch {
      selected = []
    }
  }
  const file = join(workspace.profileStorage, 'generated-databases.yml')
  if (generated) {
    manifests.unshift({ file: rule.manifest, files: [file], cwd: workspace.root })
  }
  return {
    manifests,
    database: {
      selected,
      choices: rule.choices.map(({ id, name, group }) => ({ id, name, group }))
    },
    generated: generated && { file, manifest: rule.manifest, ...generated }
  }
}

export async function readStatus(workspace: IsolationWorkspace): Promise<DockerIsolationStatus> {
  const [enabled, profiles] = await Promise.all([
    getEnabled(workspace),
    loadDockerProfiles(workspace.root, workspace.profileSettings)
  ])
  const { manifests, database, generated } = await workspaceManifests(workspace, profiles.active)
  const status: DockerIsolationStatus = {
    primary: workspace.primary,
    enabled,
    supported: true,
    project: workspace.project,
    bindIp: DOCKER_ISOLATION_BIND_IP,
    running: false,
    composeFiles: manifests.map(({ file }) => file),
    activeFiles: [],
    profiles: profiles.options.map(({ key, profile }) => ({ key, name: profile.name })),
    profileSelection: profiles.selection,
    activeProfile: profiles.active?.name,
    databases: database,
    profileActions: [],
    ports: [],
    ingress: [],
    usesLoopbackFallback: false
  }
  const ideEnv = generated?.ideEnv ?? profiles.active?.ideEnv
  if (
    workspace.git &&
    ideEnv &&
    (await readGeneratedIdeEnv(join(workspace.root, ideEnv.output)).catch(() => false))
  ) {
    status.ideEnv = ideEnv.output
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
    if (enabled && !workspace.primary) {
      status.profileActions = availableProfileActions(profiles.active, status.ports)
    }
    status.health = await readProfileHealth(
      workspace.project,
      workspace.root,
      status.ingress,
      status.running ? profiles.active?.healthCheck : undefined
    )
  } catch (error) {
    status.supported = false
    status.reason = error instanceof Error ? error.message : String(error)
  }
  return status
}

export async function runStack(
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
    await removeManagedFiles(workspace.profileStorage, project)
    const remaining = await listIsolationContainers(docker, workspace.project)
    await pruneIsolationNetworks(docker, workspace.project, remaining.length ? project : undefined)
    resetProfileHealth(workspace.project)
    return
  }

  if (!(await getEnabled(workspace))) {
    throw new Error('Enable Docker isolation for this workspace first.')
  }
  const profiles = await loadDockerProfiles(workspace.root, workspace.profileSettings)
  const profile = profiles.active
  const { manifests, generated } = await workspaceManifests(workspace, profile)
  const manifest = manifests.find((candidate) => candidate.file === file)
  if (!manifest) {
    throw new Error('The Compose manifest was not found in this workspace.')
  }
  for (const group of profile?.manifests?.exclusive ?? []) {
    const conflict =
      group.includes(file) &&
      containers.find(({ manifest }) => manifest !== file && group.includes(manifest))
    if (conflict) {
      throw new Error(`Stop ${conflict.manifest} before starting ${file}.`)
    }
  }
  const [inputs, networking] = await Promise.all([
    profile ? readComposeProfileInputs(workspace.root, profile) : undefined,
    resolveBridgeNetworking(docker, workspace.leases)
  ])
  if (generated && inputs) {
    inputs.source = appendDatabaseEnv(inputs.source, generated.env)
    if (file === generated.manifest) {
      await writeDockerProfileFile(generated.file, JSON.stringify(generated.model))
    }
  }
  const model = await resolveIsolatedCompose(
    docker,
    {
      cwd: manifest.cwd,
      workspaceRoot: workspace.root,
      project,
      workspaceProject: workspace.project,
      files: manifest.files,
      manifest: file,
      profile: inputs,
      primaryCheckout: workspace.primaryCheckout,
      profileStorage: join(workspace.profileStorage, project),
      managedFilesStorage: workspace.profileStorage,
      generatedFiles: file === generated?.manifest ? generated.generatedFiles : undefined
    },
    networking
  )
  await startIsolatedCompose(
    docker,
    model,
    seeds.length ? () => restoreVolumeSeeds(docker, workspace.seeds, seeds, model) : undefined
  )
  resetProfileHealth(workspace.project)
}

export async function refreshProfileArtifacts(
  workspace: IsolationWorkspace
): Promise<DockerIsolationStatus> {
  const status = await readStatus(workspace)
  const { active } = await loadDockerProfiles(workspace.root, workspace.profileSettings)
  const { generated } = await workspaceManifests(workspace, active)
  const ideEnv = generated?.ideEnv ?? active?.ideEnv
  if (workspace.git && !workspace.primary && ideEnv && status.supported) {
    try {
      const generated = await syncIdeEnv(
        workspace.root,
        ideEnv,
        status.ports,
        (status.ingress.find(({ target }) => target === 80 || target === 443) ?? status.ingress[0])
          ?.ip,
        status.running
      )
      status.ideEnv = generated ? ideEnv.output : undefined
    } catch (error) {
      status.ideEnvError = error instanceof Error ? error.message : String(error)
    }
  }
  return status
}
