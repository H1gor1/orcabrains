import { runProcess } from '@orca/process-host'
import { app, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { isTrustedUIRenderer } from '../ipc/ui'
import type { IpcHandleRegistrar } from '../ipc/lazy-ipc-handle-group'
import { DatabaseDriverInstallation } from './database-driver-installation'
import {
  DatabaseConnections,
  databaseDraftSchema,
  databaseDriverSchema,
  databaseProfileIdSchema
} from './database-connections'

const connectionSchema = lazyZodSchema(() =>
  z.object({
    driver: databaseDriverSchema,
    url: z.string().min(1).max(8192)
  })
)
const querySchema = lazyZodSchema(() =>
  connectionSchema.extend({
    query: z.string().min(1).max(1_000_000),
    maxRows: z.number().int().min(1).max(10_000).optional()
  })
)
const responseSchema = lazyZodSchema(() =>
  z.discriminatedUnion('ok', [
    z.object({ id: z.literal('1'), ok: z.literal(true), data: z.unknown() }),
    z.object({ id: z.literal('1'), ok: z.literal(false), error: z.string() })
  ])
)
const queryResultSchema = lazyZodSchema(() =>
  z.object({
    columns: z.array(z.string()),
    rows: z.array(z.array(z.string().nullable())),
    truncated: z.boolean()
  })
)
const connectionResultSchema = lazyZodSchema(() => z.object({ version: z.string() }))

type DatabaseRequest =
  | ({ command: 'testConnection' | 'inspectSchema' } & z.infer<typeof connectionSchema>)
  | ({ command: 'executeQuery' } & z.infer<typeof querySchema>)

function redactConnection(error: string, connection: string): string {
  let message = error.replaceAll(connection, '[connection URL]')
  try {
    const { password, searchParams } = new URL(connection)
    if (password) {
      message = message.replaceAll(password, '[password]')
      message = message.replaceAll(decodeURIComponent(password), '[password]')
    }
    const token = searchParams.get('token')
    if (token) {
      message = message.replaceAll(token, '[token]')
    }
  } catch {
    // Driver-specific connection strings need not be URLs.
  }
  return message
}

async function runDatabaseRequest<T>(
  installation: DatabaseDriverInstallation,
  request: DatabaseRequest,
  schema: z.ZodType<T>
): Promise<T> {
  const program = await installation.installedDriver(request.driver)
  if (!program) {
    throw new Error('Download this database driver before using it.')
  }
  const result = await runProcess({
    program,
    cwd: app.getPath('home'),
    input: `${JSON.stringify({ id: '1', ...request })}\n`,
    timeoutMs: 60_000,
    killOnOutputLimit: true
  })
  if (result.timedOut) {
    throw new Error('The database operation timed out.')
  }
  if (result.outputTruncated) {
    throw new Error('The database response is too large. Try fetching fewer rows or columns.')
  }
  if (result.code !== 0) {
    throw new Error('The database driver exited before completing the operation.')
  }
  let response: z.infer<typeof responseSchema>
  try {
    response = responseSchema.parse(JSON.parse(result.stdout))
  } catch {
    throw new Error('The database driver returned an invalid response.')
  }
  if (!response.ok) {
    throw new Error(redactConnection(response.error, request.url))
  }
  return schema.parse(response.data)
}

function assertMainFrame(event: IpcMainInvokeEvent): void {
  if (!isTrustedUIRenderer(event.sender) || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('Database tools are available from the main Orca window.')
  }
}

export function registerDatabaseHandlers(ipc: IpcHandleRegistrar): void {
  const installation = new DatabaseDriverInstallation(
    join(app.getPath('userData'), 'database-drivers')
  )
  const connections = new DatabaseConnections(join(app.getPath('userData'), 'database-connections'))

  ipc.handle('database:listConnections', async (event) => {
    assertMainFrame(event)
    return connections.list()
  })
  ipc.handle('database:readConnection', async (event, input) => {
    assertMainFrame(event)
    return connections.readUrl(databaseProfileIdSchema.parse(input))
  })
  ipc.handle('database:saveConnection', async (event, input) => {
    assertMainFrame(event)
    return connections.save(databaseDraftSchema.parse(input))
  })
  ipc.handle('database:removeConnection', async (event, input) => {
    assertMainFrame(event)
    return connections.remove(databaseProfileIdSchema.parse(input))
  })

  ipc.handle('database:listDrivers', async (event) => {
    assertMainFrame(event)
    return installation.listDrivers()
  })

  ipc.handle('database:installDriver', async (event, input) => {
    assertMainFrame(event)
    return installation.install(databaseDriverSchema.parse(input))
  })

  ipc.handle('database:testConnection', async (event, input) => {
    assertMainFrame(event)
    const args = connectionSchema.parse(input)
    return runDatabaseRequest(
      installation,
      { command: 'testConnection', ...args },
      connectionResultSchema
    )
  })

  ipc.handle('database:inspectSchema', async (event, input) => {
    assertMainFrame(event)
    const args = connectionSchema.parse(input)
    return runDatabaseRequest(
      installation,
      { command: 'inspectSchema', ...args },
      queryResultSchema
    )
  })

  ipc.handle('database:executeQuery', async (event, input) => {
    assertMainFrame(event)
    const args = querySchema.parse(input)
    return runDatabaseRequest(installation, { command: 'executeQuery', ...args }, queryResultSchema)
  })
}
