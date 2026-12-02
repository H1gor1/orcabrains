import type { IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import type { IpcHandleRegistrar } from '../ipc/lazy-ipc-handle-group'
import { isTrustedUIRenderer } from '../ipc/ui'
import type { Store } from '../persistence/loading-store/store'
import { COMPOSE_PROJECT_PATTERN, CONTAINER_ID_PATTERN } from './docker-compose-authorization'
import { readDockerLogs, runDockerAction } from './docker-actions'
import { inspectDockerServices } from './docker-inspect'
import { authorizeWorkspaceRoot } from './docker-workspace-authorization'

const nonEmptyPathSchema = z.lazy(() => z.string().min(1).max(8192))
const worktreeIdSchema = z.lazy(() => z.string().min(1).max(8192))
const projectNameSchema = z.lazy(() => z.string().regex(COMPOSE_PROJECT_PATTERN))
const containerIdSchema = z.lazy(() => z.string().regex(CONTAINER_ID_PATTERN))

const inspectRequestSchema = z.lazy(() =>
  z.object({
    worktreeId: worktreeIdSchema,
    worktreePath: nonEmptyPathSchema
  })
)

const actionRequestSchema = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('compose'),
      worktreeId: worktreeIdSchema,
      worktreePath: nonEmptyPathSchema,
      action: z.enum(['up', 'restart', 'stop', 'down']),
      project: projectNameSchema,
      configFiles: z.array(nonEmptyPathSchema).min(1).max(16),
      workingDir: nonEmptyPathSchema.optional()
    }),
    z.object({
      kind: z.literal('container'),
      worktreeId: worktreeIdSchema,
      worktreePath: nonEmptyPathSchema,
      action: z.enum(['start', 'stop', 'restart', 'remove']),
      containerId: containerIdSchema
    })
  ])
)

const logsRequestSchema = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('compose'),
      worktreeId: worktreeIdSchema,
      worktreePath: nonEmptyPathSchema,
      project: projectNameSchema,
      configFiles: z.array(nonEmptyPathSchema).min(1).max(16),
      workingDir: nonEmptyPathSchema.optional(),
      tail: z.number().int().min(1).max(1000).optional()
    }),
    z.object({
      kind: z.literal('container'),
      worktreeId: worktreeIdSchema,
      worktreePath: nonEmptyPathSchema,
      containerId: containerIdSchema,
      tail: z.number().int().min(1).max(1000).optional()
    })
  ])
)

function assertMainFrame(event: IpcMainInvokeEvent): void {
  if (!isTrustedUIRenderer(event.sender) || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('Docker Services are available from the main Orca window.')
  }
}

export function registerDockerServicesHandlers(store: Store, ipc: IpcHandleRegistrar): void {
  ipc.handle('dockerServices:inspect', async (event, input: unknown) => {
    assertMainFrame(event)
    const args = inspectRequestSchema.parse(input)
    const root = await authorizeWorkspaceRoot(store, args.worktreeId, args.worktreePath)
    return inspectDockerServices(root)
  })

  ipc.handle('dockerServices:runAction', async (event, input: unknown) => {
    assertMainFrame(event)
    const args = actionRequestSchema.parse(input)
    const root = await authorizeWorkspaceRoot(store, args.worktreeId, args.worktreePath)
    return runDockerAction(root, args)
  })

  ipc.handle('dockerServices:readLogs', async (event, input: unknown) => {
    assertMainFrame(event)
    const args = logsRequestSchema.parse(input)
    const root = await authorizeWorkspaceRoot(store, args.worktreeId, args.worktreePath)
    return readDockerLogs(root, args)
  })
}
