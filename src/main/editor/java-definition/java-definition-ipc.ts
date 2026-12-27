import { app, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import {
  isJavaDefinitionPath,
  MAX_JAVA_DEFINITION_SOURCE_LENGTH,
  type JavaDefinition,
  type JavaDefinitionRequest
} from '../../../shared/editor-language/java-definition-contract'
import type { IpcHandleRegistrar } from '../../ipc/lazy-ipc-handle-group'
import { isTrustedUIRenderer } from '../../ipc/ui'
import type { Store } from '../../persistence/loading-store/store'
import { JavaAnalyzerPool } from './java-analyzer-pool'
import { findJavaDefinition, findJavaReferences } from './java-definition-engine'
import { resolveLocalEditorWorkspace } from '../local-editor-workspace'

const requestSchema = z.lazy(() =>
  z.object({
    worktreeId: z.string().min(1).max(8192),
    relativePath: z.string().max(8192).refine(isJavaDefinitionPath),
    text: z.string().max(MAX_JAVA_DEFINITION_SOURCE_LENGTH),
    offset: z.int().nonnegative().max(MAX_JAVA_DEFINITION_SOURCE_LENGTH)
  })
)

const hoverRequestSchema = z.lazy(() =>
  z.object({
    worktreeId: z.string().min(1).max(8192),
    relativePath: z.string().max(8192).refine(isJavaDefinitionPath),
    text: z.string().max(MAX_JAVA_DEFINITION_SOURCE_LENGTH),
    offset: z.int().nonnegative().max(MAX_JAVA_DEFINITION_SOURCE_LENGTH),
    requestId: z.string().min(1).max(128).optional()
  })
)

const documentSymbolRequestSchema = z.lazy(() =>
  z.object({
    worktreeId: z.string().min(1).max(8192),
    relativePath: z.string().max(8192).refine(isJavaDefinitionPath),
    text: z.string().max(MAX_JAVA_DEFINITION_SOURCE_LENGTH)
  })
)

const isTrustedEditor = (event: IpcMainInvokeEvent): boolean =>
  isTrustedUIRenderer(event.sender) && event.senderFrame === event.sender.mainFrame

export function registerJavaDefinitionHandlers(store: Store, ipc: IpcHandleRegistrar): void {
  const analyzer = new JavaAnalyzerPool()
  app.once('will-quit', () => analyzer.dispose())
  const warming = new Set<string>()
  ipc.handle('javaDefinition:warmup', async (event, id: unknown) => {
    if (
      !isTrustedEditor(event) ||
      typeof id !== 'string' ||
      !id ||
      id.length > 8192 ||
      warming.has(id) ||
      warming.size >= 2
    ) {
      return
    }
    warming.add(id)
    try {
      const root = await resolveLocalEditorWorkspace(store, id)
      if (root) {
        await analyzer.warm(root)
      }
    } catch {
      // A lookup can retry if the workspace becomes available.
    } finally {
      warming.delete(id)
    }
  })
  const pending = new Set<{
    request: JavaDefinitionRequest
    references: boolean
    result: Promise<JavaDefinition[]>
  }>()
  function lookup(event: IpcMainInvokeEvent, raw: unknown, references: boolean) {
    if (!isTrustedEditor(event)) {
      return []
    }
    const parsed = requestSchema.safeParse(raw)
    if (!parsed.success || parsed.data.offset > parsed.data.text.length) {
      return []
    }
    const request = parsed.data
    const existing = [...pending].find(
      (entry) =>
        entry.references === references &&
        entry.request.worktreeId === request.worktreeId &&
        entry.request.relativePath === request.relativePath &&
        entry.request.offset === request.offset &&
        entry.request.text === request.text
    )
    if (existing) {
      return existing.result
    }
    if (pending.size >= 2) {
      return []
    }
    const result = resolveLocalEditorWorkspace(store, request.worktreeId)
      .then(async (root) => {
        if (!root) {
          return []
        }
        if (references) {
          return findJavaReferences(root, request)
        }
        const definition =
          (await analyzer.resolve(root, request)) ?? (await findJavaDefinition(root, request))
        return definition ? [definition] : []
      })
      .catch(() => [])
      .finally(() => {
        pending.delete(entry)
      })
    const entry = { request, references, result }
    pending.add(entry)
    return result
  }
  ipc.handle(
    'javaDefinition:resolve',
    async (event, raw: unknown) => (await lookup(event, raw, false))[0] ?? null
  )
  ipc.handle('javaDefinition:references', (event, raw: unknown) => lookup(event, raw, true))

  let activeHoverRequestId: string | undefined
  ipc.handle('javaDefinition:hover', async (event, raw: unknown) => {
    if (!isTrustedEditor(event) || pending.size > 0) {
      return null
    }
    const parsed = hoverRequestSchema.safeParse(raw)
    if (!parsed.success || parsed.data.offset > parsed.data.text.length) {
      return null
    }
    const request = parsed.data
    if (activeHoverRequestId && activeHoverRequestId !== request.requestId) {
      analyzer.cancelHover(activeHoverRequestId)
    }
    activeHoverRequestId = request.requestId
    try {
      const root = await resolveLocalEditorWorkspace(store, request.worktreeId)
      if (!root || pending.size > 0 || activeHoverRequestId !== request.requestId) {
        return null
      }
      return await analyzer.hover(root, request)
    } catch {
      return null
    } finally {
      if (activeHoverRequestId === request.requestId) {
        activeHoverRequestId = undefined
      }
    }
  })

  ipc.handle('javaDefinition:cancelHover', (event, raw: unknown) => {
    if (!isTrustedEditor(event) || typeof raw !== 'string' || !raw || raw.length > 128) {
      return
    }
    if (activeHoverRequestId === raw) {
      activeHoverRequestId = undefined
    }
    analyzer.cancelHover(raw)
  })

  ipc.handle('javaDefinition:documentSymbols', async (event, raw: unknown) => {
    if (!isTrustedEditor(event)) {
      return []
    }
    const parsed = documentSymbolRequestSchema.safeParse(raw)
    if (!parsed.success) {
      return []
    }
    try {
      const root = await resolveLocalEditorWorkspace(store, parsed.data.worktreeId)
      if (!root) {
        return []
      }
      return await analyzer.documentSymbols(root, parsed.data)
    } catch {
      return []
    }
  })
}
