import { stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { z } from 'zod'
import { resolveNodeDebugRuntime } from './node-debug-runtime'
import type { IpcHandleRegistrar } from '../ipc/lazy-ipc-handle-group'
import type { Store } from '../persistence/loading-store/store'
import { NodeDebugSession } from './node-debug-session'
import {
  authorizeDebugBreakpoints,
  authorizeDebugPath,
  debugArgumentsSchema,
  debugPathSchema,
  registerWorkspaceDebugHandlers,
  workspaceDebugStartFields
} from './workspace-debug-ipc'

const startSchema = z.lazy(() =>
  z.object({
    ...workspaceDebugStartFields(),
    entry: debugPathSchema,
    nodeOptions: debugArgumentsSchema.optional(),
    runtime: z
      .union([
        z.object({
          interpreter: z.object({
            executable: debugPathSchema,
            homeRelative: z.boolean().optional()
          })
        }),
        z.object({ version: z.string().min(1).max(128), source: debugPathSchema })
      ])
      .optional()
  })
)

export function registerNodeDebugHandlers(store: Store, ipc: IpcHandleRegistrar): void {
  registerWorkspaceDebugHandlers(store, ipc, 'nodeDebug', startSchema, async (args, root) => {
    const [entry, cwd, breakpoints] = await Promise.all([
      authorizeDebugPath(root, args.entry),
      authorizeDebugPath(root, args.cwd),
      authorizeDebugBreakpoints(root, args.breakpoints)
    ])
    const node = await resolveNodeDebugRuntime(cwd, args.runtime)
    if (!node) {
      throw new Error('Install Node.js on this desktop host to debug a Node program.')
    }
    const [entryStat, cwdStat] = await Promise.all([stat(entry), stat(cwd)])
    if (
      !['.js', '.mjs', '.cjs', '.ts', '.mts', '.cts'].includes(extname(entry).toLowerCase()) ||
      !entryStat.isFile() ||
      !cwdStat.isDirectory()
    ) {
      throw new Error('Select a Node script and an existing working directory.')
    }
    return () =>
      new NodeDebugSession({
        node,
        root,
        entry,
        cwd,
        args: args.args,
        nodeOptions: args.nodeOptions,
        env: args.env,
        breakpoints
      })
  })
}
