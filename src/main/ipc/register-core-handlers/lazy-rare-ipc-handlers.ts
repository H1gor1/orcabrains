import type { Store } from '../../persistence/loading-store/store'
import { registerLazyIpcHandleGroup } from '../lazy-ipc-handle-group'

export const NOTEBOOK_IPC_CHANNELS = [
  'notebook:listPythonEnvironments',
  'notebook:describePython',
  'notebook:startKernel',
  'notebook:installIpykernel',
  'notebook:createVenv',
  'notebook:execute',
  'notebook:interrupt',
  'notebook:shutdownKernel'
] as const

export const PET_IPC_CHANNELS = [
  'pet:import',
  'pet:importPetBundle',
  'pet:read',
  'pet:delete'
] as const

export const ORCA_UNINSTALL_IPC_CHANNELS = [
  'orcaUninstall:getPlan',
  'orcaUninstall:runStep',
  'orcaUninstall:finish'
] as const

export const BITBUCKET_IPC_CHANNELS = [
  'bitbucket:connect',
  'bitbucket:disconnect',
  'bitbucket:status'
] as const

export const EXPORT_IPC_CHANNELS = ['export:html-to-pdf'] as const
export const FEEDBACK_IPC_CHANNELS = ['feedback:submit'] as const
export const LINK_PREVIEW_IPC_CHANNELS = ['linkPreview:get'] as const
export const DOCKER_SERVICES_IPC_CHANNELS = [
  'dockerServices:inspect',
  'dockerServices:runAction',
  'dockerServices:readLogs'
] as const

const DATABASE_IPC_CHANNELS = [
  'database:listDrivers',
  'database:listConnections',
  'database:readConnection',
  'database:saveConnection',
  'database:removeConnection',
  'database:installDriver',
  'database:installGridDriver',
  'database:readTableGrid',
  'database:applyTableGrid',
  'database:testConnection',
  'database:inspectSchema',
  'database:executeQuery'
] as const

const DOCKER_ISOLATION_IPC_CHANNELS = [
  'dockerIsolation:get',
  'dockerIsolation:action',
  'dockerIsolation:databases',
  'dockerIsolation:profile',
  'dockerIsolation:setEnabled',
  'dockerIsolation:run',
  'dockerIsolation:listSeeds',
  'dockerIsolation:generateSeed',
  'dockerIsolation:cleanup'
] as const

export function registerLazyRareIpcHandlers(store: Store): void {
  registerLazyIpcHandleGroup(['editorESLint:run'], async (ipc) => {
    const { registerEditorESLintHandlers } = await import('../../editor/eslint/editor-eslint-ipc')
    registerEditorESLintHandlers(store, ipc)
  })
  registerLazyIpcHandleGroup(
    [
      'javaDefinition:resolve',
      'javaDefinition:references',
      'javaDefinition:warmup',
      'javaDefinition:hover',
      'javaDefinition:cancelHover',
      'javaDefinition:documentSymbols'
    ],
    async (ipc) => {
      const { registerJavaDefinitionHandlers } =
        await import('../../editor/java-definition/java-definition-ipc')
      registerJavaDefinitionHandlers(store, ipc)
    }
  )
  registerLazyIpcHandleGroup(
    ['nodeDebug:start', 'nodeDebug:read', 'nodeDebug:command'],
    async (ipc) => {
      const { registerNodeDebugHandlers } = await import('../../ide-debug/node-debug-ipc')
      registerNodeDebugHandlers(store, ipc)
    }
  )
  registerLazyIpcHandleGroup(
    [
      'javaDebug:start',
      'javaDebug:read',
      'javaDebug:command',
      'javaDebug:resolveJavaHome',
      'javaDebug:setBreakpoints'
    ],
    async (ipc) => {
      const { registerJavaDebugHandlers } = await import('../../ide-debug/java-debug-ipc')
      registerJavaDebugHandlers(store, ipc)
    }
  )
  registerLazyIpcHandleGroup(ORCA_UNINSTALL_IPC_CHANNELS, async (ipc) => {
    const { registerOrcaUninstallHandlers } = await import('../orca-uninstall')
    registerOrcaUninstallHandlers(store, ipc)
  })
  registerLazyIpcHandleGroup(BITBUCKET_IPC_CHANNELS, async (ipc) => {
    const { registerBitbucketHandlers } = await import('../source-control/bitbucket')
    registerBitbucketHandlers(ipc)
  })
  registerLazyIpcHandleGroup(FEEDBACK_IPC_CHANNELS, async (ipc) => {
    const { registerFeedbackHandlers } = await import('../feedback/feedback')
    registerFeedbackHandlers(ipc)
  })
  registerLazyIpcHandleGroup(EXPORT_IPC_CHANNELS, async (ipc) => {
    const { registerExportHandlers } = await import('../export')
    registerExportHandlers(ipc)
  })
  registerLazyIpcHandleGroup(NOTEBOOK_IPC_CHANNELS, async (ipc) => {
    const { registerNotebookHandlers } = await import('../notebook')
    registerNotebookHandlers(store, ipc)
  })
  registerLazyIpcHandleGroup(PET_IPC_CHANNELS, async (ipc) => {
    const { registerPetHandlers } = await import('../pets/pet')
    registerPetHandlers(ipc)
  })
  registerLazyIpcHandleGroup(LINK_PREVIEW_IPC_CHANNELS, async (ipc) => {
    const { registerLinkPreviewHandlers } = await import('../link-preview')
    registerLinkPreviewHandlers(ipc)
  })
  registerLazyIpcHandleGroup(DOCKER_SERVICES_IPC_CHANNELS, async (ipc) => {
    const { registerDockerServicesHandlers } =
      await import('../../docker-services/docker-services-ipc')
    registerDockerServicesHandlers(store, ipc)
  })
  registerLazyIpcHandleGroup(DATABASE_IPC_CHANNELS, async (ipc) => {
    const { registerDatabaseHandlers } = await import('../../database/database-process')
    registerDatabaseHandlers(ipc)
  })

  registerLazyIpcHandleGroup(DOCKER_ISOLATION_IPC_CHANNELS, async (ipc) => {
    const { registerDockerIsolationHandlers } =
      await import('../../docker-isolation/docker-isolation-ipc')
    registerDockerIsolationHandlers(store, ipc)
  })
}
