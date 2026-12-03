import { BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { realpath, stat } from 'node:fs/promises'
import { resolve } from 'node:path'
import { z } from 'zod'
import {
  isEditorESLintPath,
  MAX_EDITOR_ESLINT_SOURCE_LENGTH,
  type EditorESLintResult
} from '../../../shared/editor-language/editor-eslint-contract'
import { isDescendantOrEqualExact } from '../../filesystem/local-file-io/filesystem-path-containment'
import { translateMain } from '../../i18n/main-i18n'
import { isWindowsReservedDeviceName } from '../../ipc/filesystem/access/automatic-load-path-text'
import type { IpcHandleRegistrar } from '../../ipc/lazy-ipc-handle-group'
import { isTrustedUIRenderer } from '../../ipc/ui'
import type { Store } from '../../persistence/loading-store/store'
import { confirmWindowAction } from '../../window/confirm-window-action'
import { resolveLocalEditorWorkspace } from '../local-editor-workspace'
import { runProjectESLint } from './run-project-eslint'

const requestSchema = z.lazy(() =>
  z.object({
    worktreeId: z.string().min(1).max(8192),
    relativePath: z.string().max(8192).refine(isEditorESLintPath),
    text: z.string().max(MAX_EDITOR_ESLINT_SOURCE_LENGTH)
  })
)

function isTrustedEditor(event: IpcMainInvokeEvent): boolean {
  return (
    !event.sender.isDestroyed() &&
    isTrustedUIRenderer(event.sender) &&
    event.senderFrame !== null &&
    event.senderFrame === event.sender.mainFrame
  )
}

async function resolveWorkspaceFile(root: string, relativePath: string): Promise<string | null> {
  if (relativePath.split('/').some(isWindowsReservedDeviceName)) {
    return null
  }
  const canonical = await realpath(resolve(root, relativePath)).catch(() => null)
  return canonical &&
    isDescendantOrEqualExact(canonical, root) &&
    (await stat(canonical).catch(() => null))?.isFile()
    ? canonical
    : null
}

export function registerEditorESLintHandlers(store: Store, ipc: IpcHandleRegistrar): void {
  const running = new Set<number>()
  ipc.handle('editorESLint:run', async (event, raw: unknown): Promise<EditorESLintResult> => {
    if (!isTrustedEditor(event)) {
      return { kind: 'cancelled' }
    }
    const request = requestSchema.parse(raw)
    const sender = event.sender
    const owner = sender.id
    if (running.has(owner) || running.size >= 2) {
      return {
        kind: 'skipped',
        message: translateMain('editor.eslint.alreadyRunning', 'ESLint is already running.')
      }
    }
    running.add(owner)
    const lifetime = new AbortController()
    const onDestroyed = (): void => lifetime.abort()
    sender.once('destroyed', onDestroyed)
    try {
      const root = await resolveLocalEditorWorkspace(store, request.worktreeId)
      if (!root) {
        return {
          kind: 'skipped',
          message: translateMain(
            'editor.eslint.localOnly',
            'Project ESLint is available in local desktop workspaces.'
          )
        }
      }
      const filePath = resolve(root, request.relativePath)
      const canonical = await resolveWorkspaceFile(root, request.relativePath)
      if (!canonical) {
        return {
          kind: 'skipped',
          message: translateMain(
            'editor.eslint.workspaceFile',
            'ESLint requires an existing file inside the workspace.'
          )
        }
      }
      if (!isTrustedEditor(event)) {
        return { kind: 'cancelled' }
      }
      const confirmation = await confirmWindowAction(
        BrowserWindow.fromWebContents(sender),
        {
          message: translateMain('editor.eslint.confirmTitle', 'Run project ESLint?'),
          detail: translateMain(
            'editor.eslint.confirmDetail',
            'ESLint and its configuration and plugins can run code on this computer. Run them only if you trust this workspace.\n\n{{path}}',
            { path: filePath }
          ),
          confirmLabel: translateMain('editor.eslint.confirmRun', 'Run ESLint'),
          cancelLabel: translateMain('editor.eslint.confirmCancel', 'Cancel')
        },
        lifetime.signal
      )
      if (confirmation.answer !== 'allowed') {
        return { kind: 'cancelled' }
      }
      const currentRoot = await resolveLocalEditorWorkspace(store, request.worktreeId)
      if (
        currentRoot !== root ||
        (await resolveWorkspaceFile(root, request.relativePath)) !== canonical ||
        !isTrustedEditor(event)
      ) {
        return { kind: 'cancelled' }
      }
      return await runProjectESLint(root, filePath, request.text, lifetime.signal)
    } finally {
      sender.removeListener('destroyed', onDestroyed)
      running.delete(owner)
    }
  })
}
