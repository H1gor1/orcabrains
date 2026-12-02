import { spawnProcess } from '@orca/process-host'
import { forceTerminateProcessTree } from '@orca/process-host/process-tree-termination'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { MessageConnection } from 'vscode-jsonrpc'
import {
  createMessageConnection,
  ResponseError,
  StreamMessageReader,
  StreamMessageWriter
} from 'vscode-jsonrpc/node'
import { withTimeout } from '../../../shared/concurrency/promise-timeout-fallback'
import type {
  JavaDefinition,
  JavaDefinitionRequest
} from '../../../shared/editor-language/java-definition-contract'
import {
  javaAnalyzerPosition,
  javaAnalyzerSourcePath,
  readJavaAnalyzerTarget
} from './java-analyzer-target'

const SERVER_TIMEOUT_MS = 6_000
const IMPORT_TIMEOUT_MS = 90_000
const IMPORT_WAIT_MS = 2_000
const IMPORT_PROGRESS_TOKEN = 'java-analyzer/load'
const CONTENT_MODIFIED = -32801

export class JavaAnalyzerSession {
  private readonly child
  private readonly connection: MessageConnection
  private readonly ready: Promise<void>
  private tail = Promise.resolve()
  closed = false

  constructor(
    binary: string,
    private readonly root: string,
    onClose: () => void
  ) {
    // Keep process launch independent of the project's directory and executable search.
    this.child = spawnProcess({
      program: binary,
      args: ['lsp'],
      stdio: 'pipe',
      detached: process.platform !== 'win32'
    })
    this.connection = createMessageConnection(
      new StreamMessageReader(this.child.stdout),
      new StreamMessageWriter(this.child.stdin)
    )
    const close = (): void => {
      this.dispose()
      onClose()
    }
    this.child.on('error', close).on('close', close)
    this.child.stderr.on('error', close).resume()
    this.connection.onClose(close)
    this.connection.onError(close)
    const imported = Promise.withResolvers<void>()
    this.connection.onDispose(() =>
      imported.reject(new Error('Java analyzer closed during import'))
    )
    this.connection.onRequest('window/workDoneProgress/create', () => null)
    this.connection.onNotification(
      '$/progress',
      (progress: { token?: string; value?: { kind?: string } }) => {
        if (progress?.token === IMPORT_PROGRESS_TOKEN && progress.value?.kind === 'end') {
          imported.resolve()
        }
      }
    )
    this.connection.listen()
    this.ready = this.withDeadline(async () => {
      await Promise.all([this.withDeadline(() => this.initialize()), imported.promise])
    }, IMPORT_TIMEOUT_MS)
    void this.ready.catch(close)
  }

  private async initialize(): Promise<void> {
    const rootUri = pathToFileURL(this.root).href
    const { capabilities } = await this.connection.sendRequest<{
      capabilities?: { positionEncoding?: string; definitionProvider?: unknown }
    }>('initialize', {
      processId: process.pid,
      rootUri,
      workspaceFolders: [{ uri: rootUri, name: basename(this.root) }],
      capabilities: {
        general: { positionEncodings: ['utf-16'] },
        window: { workDoneProgress: true }
      },
      initializationOptions: {
        maven: { useCli: false },
        gradle: { enabled: process.env.ORCA_JAVA_ANALYZER_GRADLE === '1' },
        downloadSources: false,
        newFileTemplate: false,
        diagnostics: { semantic: false, workspace: false }
      }
    })
    if (
      !capabilities?.definitionProvider ||
      (capabilities.positionEncoding ?? 'utf-16') !== 'utf-16'
    ) {
      throw new Error('Java analyzer does not support UTF-16 definition requests')
    }
    await this.connection.sendNotification('initialized', {})
  }

  private async withDeadline<T>(run: () => Promise<T>, timeoutMs = SERVER_TIMEOUT_MS): Promise<T> {
    const timer = setTimeout(() => this.dispose(), timeoutMs)
    try {
      return await run()
    } finally {
      clearTimeout(timer)
    }
  }

  resolve(request: JavaDefinitionRequest): Promise<JavaDefinition | null> {
    const next = this.tail.then(() => this.lookup(request))
    this.tail = next.then(
      () => {},
      () => {}
    )
    return next
  }

  private async lookup(request: JavaDefinitionRequest): Promise<JavaDefinition | null> {
    if (
      !(await withTimeout(
        this.ready.then(() => true),
        IMPORT_WAIT_MS,
        false
      ))
    ) {
      return null
    }
    const sourcePath = await javaAnalyzerSourcePath(this.root, request.relativePath)
    const uri = pathToFileURL(sourcePath).href
    return this.withDeadline(async () => {
      await this.connection.sendNotification('textDocument/didOpen', {
        textDocument: { uri, languageId: 'java', version: 1, text: request.text }
      })
      try {
        const params = {
          textDocument: { uri },
          position: javaAnalyzerPosition(request.text, request.offset)
        }
        const result = await this.connection
          .sendRequest('textDocument/definition', params)
          .catch((error: unknown) => {
            if (error instanceof ResponseError && error.code === CONTENT_MODIFIED) {
              return this.connection.sendRequest('textDocument/definition', params)
            }
            throw error
          })
        return await readJavaAnalyzerTarget(this.root, sourcePath, request, result)
      } finally {
        if (!this.closed) {
          await this.connection.sendNotification('textDocument/didClose', {
            textDocument: { uri }
          })
        }
      }
    })
  }

  dispose(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    this.connection.dispose()
    this.child.stdin.destroy()
    void forceTerminateProcessTree(this.child).catch(() => {})
  }
}
