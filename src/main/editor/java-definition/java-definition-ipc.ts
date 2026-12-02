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

export function registerJavaDefinitionHandlers(store: Store, ipc: IpcHandleRegistrar): void {
  const pending = new Set<{
    request: JavaDefinitionRequest
    result: Promise<JavaDefinition | null>
  }>()
  ipc.handle('javaDefinition:resolve', async (event, raw: unknown) => {
    if (!isTrustedUIRenderer(event.sender) || event.senderFrame !== event.sender.mainFrame) {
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
      .then((root) => (root ? findJavaDefinition(root, request) : null))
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
