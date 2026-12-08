import { runProcess } from '@orca/process-host'
import { app, type IpcMainInvokeEvent } from 'electron'
import { createHmac, randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { isTrustedUIRenderer } from '../ipc/ui'
import type { IpcHandleRegistrar } from '../ipc/lazy-ipc-handle-group'
import { POSTGRES_SCHEMA_QUERY } from './postgres-schema-query'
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
const gridTargetSchema = lazyZodSchema(() =>
  z.object({
    connectionId: databaseProfileIdSchema,
    relation: z.object({
      schema: z.string().min(1).max(2048),
      name: z.string().max(4096),
      identity: z.string().max(8192).optional()
    })
  })
)
const gridPageSchema = lazyZodSchema(() =>
  gridTargetSchema.extend({
    offset: z.number().int().min(0).max(1_000_000),
    limit: z.number().int().min(1).max(100)
  })
)
const gridChangesSchema = lazyZodSchema(() => {
  const cells = z
    .array(
      z.object({ column: z.string().min(1).max(512), value: z.string().max(1_000_000).nullable() })
    )
    .max(512)
  return gridTargetSchema.extend({
    revision: z.string().length(64),
    changes: z
      .array(
        z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('insert'), values: cells }),
          z.object({ kind: z.literal('update'), key: cells, values: cells }),
          z.object({ kind: z.literal('delete'), key: cells })
        ])
      )
      .min(1)
      .max(100)
  })
})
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

const gridPageResultSchema = lazyZodSchema(() =>
  z.object({
    result: queryResultSchema,
    keyColumns: z.array(z.string()),
    writable: z.boolean(),
    insertable: z.boolean(),
    maxChanges: z.number().int().min(1).max(100)
  })
)
const gridChangesResultSchema = lazyZodSchema(() => z.object({ changed: z.number().int() }))

type DatabaseRequest =
  | ({ command: 'testConnection' | 'inspectSchema' } & z.infer<typeof connectionSchema>)
  | ({ command: 'executeQuery' } & z.infer<typeof querySchema>)
  | ({ command: 'readTableGrid' } & z.infer<typeof connectionSchema> &
      Omit<z.infer<typeof gridPageSchema>, 'connectionId'>)
  | ({ command: 'applyTableGrid' } & z.infer<typeof connectionSchema> &
      Omit<z.infer<typeof gridChangesSchema>, 'connectionId' | 'revision'>)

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
  const grid = request.command === 'readTableGrid' || request.command === 'applyTableGrid'
  const program = grid
    ? await installation.installedGridDriver(request.driver)
    : await installation.installedDriver(request.driver)
  if (!program) {
    throw new Error(
      grid
        ? 'Download the driver with data grid support.'
        : 'Download this database driver before using it.'
    )
  }
  const input = `${JSON.stringify({ id: '1', ...request })}\n`
  if (grid && Buffer.byteLength(input) > 4 * 1024 * 1024) {
    throw new Error('The database changes are too large. Submit fewer rows at once.')
  }
  const result = await runProcess({
    program,
    cwd: app.getPath('home'),
    input,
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

export function executeInstalledMongoCommand(url: string, query: string) {
  const installation = new DatabaseDriverInstallation(
    join(app.getPath('userData'), 'database-drivers')
  )
  return runDatabaseRequest(
    installation,
    { command: 'executeQuery', driver: 'mongodb', url, query, maxRows: 1 },
    queryResultSchema
  )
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

  ipc.handle('database:installGridDriver', async (event, input) => {
    assertMainFrame(event)
    return installation.install(databaseDriverSchema.parse(input), true)
  })

  const revisionKey = randomBytes(32)
  async function gridConnection(
    connectionId: string,
    relation: z.infer<typeof gridTargetSchema>['relation']
  ) {
    const target = await connections.readTarget(connectionId)
    const revision = createHmac('sha256', revisionKey)
      .update(JSON.stringify([connectionId, target, relation]))
      .digest('hex')
    return { target, revision }
  }

  ipc.handle('database:readTableGrid', async (event, input) => {
    assertMainFrame(event)
    const { connectionId, ...args } = gridPageSchema.parse(input)
    const { target, revision } = await gridConnection(connectionId, args.relation)
    const page = await runDatabaseRequest(
      installation,
      { command: 'readTableGrid', ...target, ...args },
      gridPageResultSchema
    )
    return { ...page, revision }
  })

  ipc.handle('database:applyTableGrid', async (event, input) => {
    assertMainFrame(event)
    const { connectionId, revision, ...args } = gridChangesSchema.parse(input)
    const connection = await gridConnection(connectionId, args.relation)
    if (connection.revision !== revision) {
      throw new Error('The connection changed. Reload the data before submitting edits.')
    }
    const { target } = connection
    return runDatabaseRequest(
      installation,
      { command: 'applyTableGrid', ...target, ...args },
      gridChangesResultSchema
    )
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
    if (args.driver === 'postgres') {
      const { columns, rows, truncated } = await runDatabaseRequest(
        installation,
        { command: 'executeQuery', ...args, query: POSTGRES_SCHEMA_QUERY, maxRows: 10_000 },
        queryResultSchema
      )
      return {
        database: rows[0]?.[0] ?? undefined,
        columns: columns.slice(1),
        rows: rows.map((row) => row.slice(1)),
        truncated
      }
    }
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
