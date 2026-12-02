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
import { findJavaDefinition } from './java-definition-engine'
import { resolveJavaDefinitionWorkspace } from './java-definition-workspace'

const requestSchema = z.lazy(() =>
  z.object({
    worktreeId: z.string().min(1).max(8192),
    relativePath: z.string().max(8192).refine(isJavaDefinitionPath),
    text: z.string().max(MAX_JAVA_DEFINITION_SOURCE_LENGTH),
    offset: z.int().nonnegative().max(MAX_JAVA_DEFINITION_SOURCE_LENGTH)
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
      const root = await resolveJavaDefinitionWorkspace(store, id)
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
    result: Promise<JavaDefinition | null>
  }>()
  ipc.handle('javaDefinition:resolve', async (event, raw: unknown) => {
    if (!isTrustedEditor(event)) {
      return null
    }
    const parsed = requestSchema.safeParse(raw)
    if (!parsed.success || parsed.data.offset > parsed.data.text.length) {
      return null
    }
    const request = parsed.data
    const existing = [...pending].find(
      (entry) =>
        entry.request.worktreeId === request.worktreeId &&
        entry.request.relativePath === request.relativePath &&
        entry.request.offset === request.offset &&
        entry.request.text === request.text
    )
    if (existing) {
      return existing.result
    }
    if (pending.size >= 2) {
      return null
    }
    const result = resolveJavaDefinitionWorkspace(store, request.worktreeId)
      .then(async (root) => {
        if (!root) {
          return null
        }
        return (await analyzer.resolve(root, request)) ?? findJavaDefinition(root, request)
      })
      .catch(() => null)
    const entry = { request, result }
    pending.add(entry)
    try {
      return await result
    } finally {
      pending.delete(entry)
    }
  })
}
