import { app, type IpcMainInvokeEvent } from 'electron'
import { lstat, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, resolve } from 'node:path'
import { stripVTControlCharacters } from 'node:util'
import { z } from 'zod'
import { isWslUncPath } from '../../shared/file-access/wsl-paths'
import type {
  NodeDebugBreakpoint,
  NodeDebugCommand,
  NodeDebugSnapshot
} from '../../shared/ide-debug/node-debug-contract'
import {
  isDescendantOrEqualExact,
  isENOENT
} from '../filesystem/local-file-io/filesystem-path-containment'
import { getAllowedRoots } from '../ipc/filesystem/access/filesystem-allowed-roots'
import type { IpcHandleRegistrar } from '../ipc/lazy-ipc-handle-group'
import { isTrustedUIRenderer } from '../ipc/ui'
import { resolveRegisteredWorktreePath } from '../ipc/worktrees/removal/registered-worktree-roots-cache'
import type { Store } from '../persistence/loading-store/store'

const worktreeIdSchema = z.lazy(() => z.string().min(1).max(8192))
export const debugPathSchema = z.lazy(() => z.string().min(1).max(8192))
export const debugArgumentsSchema = z.lazy(() => z.array(z.string().max(8192)).max(100))
const commandSchema = z.lazy(() =>
  z.enum(['pause', 'resume', 'stepOver', 'stepInto', 'stepOut', 'stop'])
)

export const debugBreakpointsSchema = z.lazy(() =>
  z.array(z.object({ file: debugPathSchema, line: z.int().min(1).max(10_000_000) })).max(64)
)

export function workspaceDebugStartFields() {
  return {
    worktreeId: worktreeIdSchema,
    worktreePath: debugPathSchema,
    cwd: debugPathSchema.or(z.literal('')),
    args: debugArgumentsSchema,
    env: z.record(z.string().regex(/^[^=\0]+$/), z.string().regex(/^[^\0]*$/)).optional(),
    breakpoints: debugBreakpointsSchema
  }
}

type WorkspaceDebugSession = {
  readonly active: boolean
  readonly snapshot: NodeDebugSnapshot
  command(command: NodeDebugCommand): Promise<void>
  setBreakpoints?(points: { path: string; line: number }[]): void
  dispose(): void
}

type DebugWorkspace = { worktreeId: string; worktreePath: string }

export function assertDebugMainFrame(event: IpcMainInvokeEvent): void {
  if (!isTrustedUIRenderer(event.sender) || event.senderFrame !== event.sender.mainFrame) {
    throw new Error('Debugging is available from the main Orca window.')
  }
}

export async function authorizeLocalDebugWorkspace(
  store: Store,
  worktreePath: string
): Promise<string> {
  if (!isAbsolute(worktreePath) || isWslUncPath(worktreePath)) {
    throw new Error('Debugging requires a local desktop workspace.')
  }
  const root = await authorizeWorkspaceRoot(store, worktreePath)
  if (isWslUncPath(root)) {
    throw new Error('Debugging requires a local desktop workspace.')
  }
  return root
}

async function resolveCanonicalPath(targetPath: string): Promise<string> {
  const trailingSegments: string[] = []
  let current = resolve(targetPath)
  while (true) {
    try {
      const canonical = resolve(await realpath(current))
      return trailingSegments.length
        ? resolve(canonical, ...trailingSegments.toReversed())
        : canonical
    } catch (error) {
      if (!isENOENT(error)) {
        throw error
      }
      const parent = dirname(current)
      if (parent === current) {
        return resolve(targetPath)
      }
      trailingSegments.push(basename(current))
      current = parent
    }
  }
}

async function authorizeWorkspaceRoot(store: Store, worktreePath: string): Promise<string> {
  const normalizedTarget = resolve(worktreePath)
  const allowedRoots = new Set<string>()
  for (const root of await getAllowedRoots(store)) {
    const normalizedRoot = resolve(root)
    allowedRoots.add(normalizedRoot)
    try {
      allowedRoots.add(resolve(await realpath(normalizedRoot)))
    } catch {
      // Ignore roots that do not exist yet.
    }
  }
  const inAllowedRoots = (candidate: string): boolean => {
    for (const root of allowedRoots) {
      if (isDescendantOrEqualExact(candidate, root)) {
        return true
      }
    }
    return false
  }
  let registered = false
  if (!inAllowedRoots(normalizedTarget)) {
    await resolveRegisteredWorktreePath(normalizedTarget, store)
    registered = true
  }
  const [stats, canonical] = await Promise.all([
    lstat(normalizedTarget),
    realpath(normalizedTarget).then((resolvedPath) => resolve(resolvedPath))
  ])
  if (!inAllowedRoots(canonical) && (!registered || stats.isSymbolicLink())) {
    throw new Error('Debugging requires an authorized local workspace.')
  }
  return canonical
}

export async function authorizeDebugPath(root: string, path: string): Promise<string> {
  const candidate = resolve(root, path)
  if (!isDescendantOrEqualExact(candidate, root)) {
    throw new Error('Debug files and working directories must be inside the workspace.')
  }
  const canonical = await resolveCanonicalPath(candidate)
  if (!isDescendantOrEqualExact(canonical, root)) {
    throw new Error('Debug files and working directories must be inside the workspace.')
  }
  return canonical
}

export async function authorizeDebugBreakpoints(
  root: string,
  input: NodeDebugBreakpoint[]
): Promise<{ path: string; line: number }[]> {
  const breakpoints = await Promise.all(
    input.map(async ({ file, line }) => ({
      path: await authorizeDebugPath(root, file),
      line
    }))
  )
  const unique = new Map(
    breakpoints.map((point) => [JSON.stringify([point.path, point.line]), point])
  )
  return [...unique.values()]
}

export function registerWorkspaceDebugHandlers<Input extends DebugWorkspace>(
  store: Store,
  ipc: IpcHandleRegistrar,
  prefix: 'nodeDebug' | 'javaDebug',
  schema: z.ZodType<Input>,
  prepare: (args: Input, root: string) => Promise<() => WorkspaceDebugSession>
): void {
  const sessions = new Map<
    string,
    { owner: number; root: string; session: WorkspaceDebugSession; breakpointRevision: number }
  >()
  const hookedOwners = new Set<number>()

  ipc.handle(`${prefix}:start`, async (event, input: unknown) => {
    assertDebugMainFrame(event)
    const args = schema.parse(input)
    const root = await authorizeLocalDebugWorkspace(store, args.worktreePath)
    const launch = await prepare(args, root)
    assertDebugMainFrame(event)
    const owner = event.sender.id
    const key = `${owner}:${args.worktreeId}`
    if (sessions.get(key)?.session.active) {
      throw new Error('Stop the workspace debugger before launching another session.')
    }
    if (sessions.size >= 12) {
      const inactive = [...sessions].find(([, { session }]) => !session.active)
      if (!inactive) {
        throw new Error('Stop another debug session before launching a new one.')
      }
      sessions.delete(inactive[0])
    }
    if (!hookedOwners.has(owner)) {
      hookedOwners.add(owner)
      event.sender.once('destroyed', () => {
        hookedOwners.delete(owner)
        for (const [id, owned] of sessions) {
          if (owned.owner === owner) {
            owned.session.dispose()
            sessions.delete(id)
          }
        }
      })
    }
    sessions.set(key, { owner, root, session: launch(), breakpointRevision: 0 })
  })
  ipc.handle(`${prefix}:read`, (event, input: unknown) => {
    assertDebugMainFrame(event)
    const key = `${event.sender.id}:${worktreeIdSchema.parse(input)}`
    const snapshot = sessions.get(key)?.session.snapshot
    return snapshot ? { ...snapshot, output: stripVTControlCharacters(snapshot.output) } : null
  })
  ipc.handle(`${prefix}:command`, async (event, input: unknown, commandInput: unknown) => {
    assertDebugMainFrame(event)
    const key = `${event.sender.id}:${worktreeIdSchema.parse(input)}`
    await sessions.get(key)?.session.command(commandSchema.parse(commandInput))
  })
  if (prefix === 'javaDebug') {
    ipc.handle('javaDebug:setBreakpoints', async (event, input: unknown, points: unknown) => {
      assertDebugMainFrame(event)
      const key = `${event.sender.id}:${worktreeIdSchema.parse(input)}`
      const entry = sessions.get(key)
      if (!entry?.session.active) {
        return
      }
      const revision = ++entry.breakpointRevision
      const breakpoints = await authorizeDebugBreakpoints(
        entry.root,
        debugBreakpointsSchema.parse(points)
      )
      assertDebugMainFrame(event)
      if (sessions.get(key) === entry && entry.breakpointRevision === revision) {
        entry.session.setBreakpoints?.(breakpoints)
      }
    })
  }
  app.once('will-quit', () => {
    for (const { session } of sessions.values()) {
      session.dispose()
    }
    sessions.clear()
  })
}
