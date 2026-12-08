import { mkdir, rmdir } from 'node:fs/promises'
import { BrowserWindow, dialog } from 'electron'
import { z } from 'zod'
import { COMPOSE_SERVICE_NAME_PATTERN } from '../../shared/docker-services/docker-services-contract'
import type { IpcHandleRegistrar } from '../ipc/lazy-ipc-handle-group'
import type { Store } from '../persistence/loading-store/store'
import { seedContainerId } from './docker-seed-sources'
import { generateVolumeSeed, listVolumeSeeds } from './docker-volume-seeds'
import {
  listIsolationContainers,
  pruneIsolationNetworks,
  removeIsolationContainers,
  resolveLocalIsolationDocker
} from './docker-isolation-resources'
import {
  authorizeTarget,
  changeWorkspace,
  getEnabled,
  readStatus,
  refreshProfileArtifacts,
  runStack
} from './docker-isolation-workspace'
import {
  configureDatabases,
  invokeDockerProfileAction
} from './docker-workspace-profile-operations'
import { removeManagedFiles } from './docker-managed-files'
import { readProfileFile, writeDockerProfileFile } from './docker-profile-files'
import { parseDockerProjectProfile } from './docker-profile-schema'
import { loadDockerProfiles, saveProfileSelection } from './docker-profile-store'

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
  ipc.handle('dockerIsolation:databases', async (event, input: unknown) => {
    const { ids, ...target } = targetSchema
      .unwrap()
      .extend({
        ids: z.array(z.string().max(40)).min(1).max(24)
      })
      .parse(input)
    const workspace = await authorizeTarget(event, store, target)
    return changeWorkspace(workspace, () => configureDatabases(workspace, ids))
  })
  ipc.handle('dockerIsolation:action', async (event, input: unknown) => {
    const { id, ...target } = targetSchema
      .unwrap()
      .extend({ id: z.string().max(64) })
      .parse(input)
    const workspace = await authorizeTarget(event, store, target)
    return changeWorkspace(workspace, () => invokeDockerProfileAction(workspace, id))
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
      return refreshProfileArtifacts(workspace)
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
      await removeManagedFiles(workspace.profileStorage)
      await pruneIsolationNetworks(docker, workspace.project)
      if (workspace.primary && (await getEnabled(workspace))) {
        await rmdir(workspace.marker)
      }
      return refreshProfileArtifacts(workspace)
    })
  })

  ipc.handle('dockerIsolation:profile', async (event, input: unknown) => {
    const request = targetSchema
      .unwrap()
      .extend({
        action: z.enum(['select', 'import', 'export', 'restore']),
        selection: z.string().max(96).optional()
      })
      .parse(input)
    const workspace = await authorizeTarget(event, store, request)
    return changeWorkspace(workspace, async () => {
      const profiles = await loadDockerProfiles(workspace.root, workspace.profileSettings)
      const parent = BrowserWindow.fromWebContents(event.sender)
      const filters = [{ name: 'JSON', extensions: ['json'] }]
      if (request.action === 'import') {
        const settings: Electron.OpenDialogOptions = { filters, properties: ['openFile'] }
        const dialogResult = parent
          ? await dialog.showOpenDialog(parent, settings)
          : await dialog.showOpenDialog(settings)
        if (!dialogResult.canceled) {
          const source = await readProfileFile(dialogResult.filePaths[0])
          if (source === undefined) {
            throw new Error('The selected Docker profile file no longer exists.')
          }
          const profile = parseDockerProjectProfile(source)
          await saveProfileSelection(workspace.profileSettings, `imported:${profile.id}`, profile)
        }
      } else if (request.action === 'export') {
        const profile = profiles.active
        if (!profile) {
          throw new Error('Select a Docker profile to export.')
        }
        const options = { filters, defaultPath: `${profile.id}.orca-docker-profile.json` }
        const dialogResult = parent
          ? await dialog.showSaveDialog(parent, options)
          : await dialog.showSaveDialog(options)
        if (!dialogResult.canceled && dialogResult.filePath) {
          await writeDockerProfileFile(
            dialogResult.filePath,
            `${JSON.stringify(profile, null, 2)}
`
          )
        }
      } else {
        const selection = request.action === 'restore' ? 'auto' : request.selection
        if (
          selection !== 'auto' &&
          selection !== 'none' &&
          !profiles.options.some(({ key }) => key === selection)
        ) {
          throw new Error('The Docker profile is not available for this project.')
        }
        await saveProfileSelection(workspace.profileSettings, selection ?? 'auto')
      }
      return readStatus(workspace)
    })
  })
}
