import type { DockerIsolationStatus } from '../../shared/docker-isolation/docker-isolation-contract'
import { getEnabled, readStatus, type IsolationWorkspace } from './docker-isolation-workspace'
import {
  listIsolationContainers,
  inspectIsolationEndpoints,
  resolveLocalIsolationDocker
} from './docker-isolation-resources'
import { workspaceManifests } from './docker-workspace-manifests'
import { buildDatabaseCompose, saveDatabaseSelection } from './docker-profile-databases'
import { loadDockerProfiles } from './docker-profile-store'
import { readComposeProfileInputs } from './docker-profile-compose'
import { executeProfileAction } from './docker-profile-actions'

export async function configureDatabases(
  workspace: IsolationWorkspace,
  ids: string[]
): Promise<DockerIsolationStatus> {
  if (workspace.primary || !(await getEnabled(workspace))) {
    throw new Error('Enable Docker isolation in a secondary workspace first.')
  }
  const { active } = await loadDockerProfiles(workspace.root, workspace.profileSettings)
  if (!active?.databases) {
    throw new Error('This workspace has no profile database choices.')
  }
  const { database } = await workspaceManifests(workspace, active)
  if (!ids.length && !database?.projectFile) {
    throw new Error('This workspace has no project database Compose file.')
  }
  const docker = await resolveLocalIsolationDocker()
  if ((await listIsolationContainers(docker, workspace.project)).length) {
    throw new Error('Remove the isolated environment before changing its database selection.')
  }
  if (ids.length) {
    buildDatabaseCompose(active.databases, ids)
  }
  await saveDatabaseSelection(
    workspace.profileStorage,
    active.id,
    ids,
    !!ids.length && !!(database?.projectFile || database?.override)
  )
  return readStatus(workspace)
}

export async function invokeDockerProfileAction(
  workspace: IsolationWorkspace,
  id: string
): Promise<DockerIsolationStatus> {
  if (workspace.primary || !(await getEnabled(workspace))) {
    throw new Error('Docker profile actions require an isolated secondary workspace.')
  }
  const { active } = await loadDockerProfiles(workspace.root, workspace.profileSettings)
  if (!active) {
    throw new Error('Select a Docker profile first.')
  }
  const docker = await resolveLocalIsolationDocker()
  const containers = await listIsolationContainers(docker, workspace.project)
  const { ports } = await inspectIsolationEndpoints(docker, containers)
  const inputs = await readComposeProfileInputs(workspace.root, active)
  await executeProfileAction(workspace.root, active, id, ports, inputs.source)
  return readStatus(workspace)
}
