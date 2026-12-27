import { spawnProcess } from '@orca/process-host'
import { forceTerminateProcessTree } from '@orca/process-host/process-tree-termination'
import { basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CancellationTokenSource, type MessageConnection } from 'vscode-jsonrpc'
import {
  createMessageConnection,
  ResponseError,
  StreamMessageReader,
  StreamMessageWriter
} from 'vscode-jsonrpc/node'
import { withTimeout } from '../../../shared/concurrency/promise-timeout-fallback'
import type {
  JavaDefinition,
  JavaDefinitionRequest,
  JavaDocumentSymbol,
  JavaDocumentSymbolRequest,
  JavaHover,
  JavaHoverRequest
} from '../../../shared/editor-language/java-definition-contract'
import { parseJavaDocumentSymbols, parseJavaHover } from './java-analyzer-lsp-parsers'
import { JavaAnalyzerScheduler } from './java-analyzer-scheduler'
import {
  javaAnalyzerPosition,
  javaAnalyzerSourcePath,
  readJavaAnalyzerTarget
} from './java-analyzer-target'

const SERVER_TIMEOUT_MS = 6_000
const HOVER_TIMEOUT_MS = 1_500
const OUTLINE_TIMEOUT_MS = 3_000
const IMPORT_TIMEOUT_MS = 90_000
const IMPORT_WAIT_MS = 2_000
const IMPORT_PROGRESS_TOKEN = 'java-analyzer/load'
const CONTENT_MODIFIED = -32801

export class JavaAnalyzerSession {
  private readonly child
  private readonly connection: MessageConnection
  private readonly ready: Promise<void>
  private readonly scheduler = new JavaAnalyzerScheduler()
  private readySettled = false
  private supportsHover = false
  private supportsDocumentSymbol = false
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
      this.readySettled = true
    }, IMPORT_TIMEOUT_MS)
    void this.ready.catch(close)
  }

  get isReady(): boolean {
    return this.readySettled && !this.closed
  }

  private async initialize(): Promise<void> {
    const rootUri = pathToFileURL(this.root).href
    const { capabilities } = await this.connection.sendRequest<{
      capabilities?: {
        positionEncoding?: string
        definitionProvider?: unknown
        hoverProvider?: unknown
        documentSymbolProvider?: unknown
      }
    }>('initialize', {
      processId: process.pid,
      rootUri,
      workspaceFolders: [{ uri: rootUri, name: basename(this.root) }],
      capabilities: {
        general: { positionEncodings: ['utf-16'] },
        window: { workDoneProgress: true },
        textDocument: {
          hover: { contentFormat: ['markdown', 'plaintext'] },
          documentSymbol: { hierarchicalDocumentSymbolSupport: true }
        }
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
    this.supportsHover = Boolean(capabilities.hoverProvider)
    this.supportsDocumentSymbol = Boolean(capabilities.documentSymbolProvider)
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

  private async withCancellableRequest<T>(
    method: string,
    params: unknown,
    signal: AbortSignal,
    timeoutMs: number
  ): Promise<T | null> {
    if (signal.aborted || this.closed) {
      return null
    }
    const cts = new CancellationTokenSource()
    const onAbort = (): void => cts.cancel()
    signal.addEventListener('abort', onAbort, { once: true })
    const timer = setTimeout(() => cts.cancel(), timeoutMs)
    try {
      const result = await this.connection.sendRequest<T>(method, params, cts.token)
      return signal.aborted || this.closed ? null : result
    } catch {
      // Non-destructive: hover/outline timeouts or cancellations never dispose the warm session.
      return null
    } finally {
      clearTimeout(timer)
      signal.removeEventListener('abort', onAbort)
      cts.dispose()
    }
  }

  resolve(request: JavaDefinitionRequest): Promise<JavaDefinition | null> {
    return this.scheduler.enqueue('definition', () => this.lookup(request), null)
  }

  hover(request: JavaHoverRequest): Promise<JavaHover | null> {
    if (!this.isReady || !this.supportsHover) {
      return Promise.resolve(null)
    }
    return this.scheduler.enqueue(
      'hover',
      (signal) => this.lookupHover(request, signal),
      null,
      request.requestId
    )
  }

  cancelHover(requestId?: string): void {
    this.scheduler.cancelHover(requestId)
  }

  documentSymbols(request: JavaDocumentSymbolRequest): Promise<JavaDocumentSymbol[]> {
    return this.scheduler.enqueue(
      'outline',
      (signal) => this.lookupDocumentSymbols(request, signal),
      []
    )
  }

  private waitReady(): Promise<boolean> {
    return withTimeout(
      this.ready.then(() => true),
      IMPORT_WAIT_MS,
      false
    )
  }

  private async lookup(request: JavaDefinitionRequest): Promise<JavaDefinition | null> {
    if (!(await this.waitReady())) {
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

  private async withOpenDocument<T>(
    relativePath: string,
    text: string,
    signal: AbortSignal,
    fallback: T,
    run: (uri: string) => Promise<T>
  ): Promise<T> {
    const sourcePath = await javaAnalyzerSourcePath(this.root, relativePath)
    if (signal.aborted || this.closed) {
      return fallback
    }
    const uri = pathToFileURL(sourcePath).href
    await this.connection.sendNotification('textDocument/didOpen', {
      textDocument: { uri, languageId: 'java', version: 1, text }
    })
    try {
      return await run(uri)
    } finally {
      if (!this.closed) {
        await this.connection
          .sendNotification('textDocument/didClose', { textDocument: { uri } })
          .catch(() => {})
      }
    }
  }

  private async lookupHover(
    request: JavaHoverRequest,
    signal: AbortSignal
  ): Promise<JavaHover | null> {
    if (signal.aborted || !this.isReady || !this.supportsHover) {
      return null
    }
    return this.withOpenDocument(request.relativePath, request.text, signal, null, async (uri) => {
      const raw = await this.withCancellableRequest(
        'textDocument/hover',
        { textDocument: { uri }, position: javaAnalyzerPosition(request.text, request.offset) },
        signal,
        HOVER_TIMEOUT_MS
      )
      return raw ? parseJavaHover(raw) : null
    })
  }

  private async lookupDocumentSymbols(
    request: JavaDocumentSymbolRequest,
    signal: AbortSignal
  ): Promise<JavaDocumentSymbol[]> {
    if (signal.aborted || !(await this.waitReady()) || !this.supportsDocumentSymbol) {
      return []
    }
    return this.withOpenDocument(request.relativePath, request.text, signal, [], async (uri) =>
      parseJavaDocumentSymbols(
        await this.withCancellableRequest<unknown[]>(
          'textDocument/documentSymbol',
          { textDocument: { uri } },
          signal,
          OUTLINE_TIMEOUT_MS
        )
      )
    )
  }

  dispose(): void {
    if (this.closed) {
      return
    }
    this.closed = true
    this.scheduler.dispose()
    this.connection.dispose()
    this.child.stdin.destroy()
    void forceTerminateProcessTree(this.child).catch(() => {})
  }
}
