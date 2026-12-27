import { delimiter, isAbsolute, join } from 'node:path'
import { getAppEnvironment, hasAppEnvironment } from '../../../shared/app-lifecycle/app-environment'
import type {
  JavaDefinition,
  JavaDefinitionRequest,
  JavaDocumentSymbol,
  JavaDocumentSymbolRequest,
  JavaHover,
  JavaHoverRequest
} from '../../../shared/editor-language/java-definition-contract'
import { resolveExecutableCommandAsync } from '../../../shared/shell/command-resolution/node-cli-command-async-resolution'
import { JavaAnalyzerSession } from './java-analyzer-session'

const MAX_SESSIONS = 2
const IDLE_MS = 2 * 60_000

type SessionEntry = {
  session: Promise<JavaAnalyzerSession | null>
  active: number
  idleTimer?: ReturnType<typeof setTimeout>
}

async function resolveJavaAnalyzer(): Promise<string | null> {
  const override = process.env.ORCA_JAVA_ANALYZER
  if (override !== undefined) {
    return isAbsolute(override) ? resolveExecutableCommandAsync(override) : null
  }
  const name = process.platform === 'win32' ? 'java-analyzer.exe' : 'java-analyzer'
  if (process.resourcesPath) {
    const bundled = await resolveExecutableCommandAsync(join(process.resourcesPath, 'bin', name))
    if (bundled) {
      return bundled
    }
  }
  if (hasAppEnvironment() && !getAppEnvironment().isPackaged()) {
    const built = await resolveExecutableCommandAsync(
      join(
        getAppEnvironment().getAppPath(),
        'native',
        'java-analyzer',
        '.build',
        `${process.platform}-${process.arch}`,
        name
      )
    )
    if (built) {
      return built
    }
  }
  const pathEnv = (process.env.PATH ?? process.env.Path ?? '')
    .split(delimiter)
    .filter((entry) => isAbsolute(entry))
    .join(delimiter)
  return resolveExecutableCommandAsync('java-analyzer', { pathEnv })
}

export class JavaAnalyzerPool {
  private readonly sessions = new Map<string, SessionEntry>()
  private disposed = false

  private remove(root: string, entry: SessionEntry): void {
    if (this.sessions.get(root) === entry) {
      this.sessions.delete(root)
    }
    clearTimeout(entry.idleTimer)
    void entry.session.then((session) => session?.dispose())
  }

  private get(root: string): SessionEntry | undefined {
    if (this.disposed) {
      return
    }
    const existing = this.sessions.get(root)
    if (existing) {
      this.sessions.delete(root)
      this.sessions.set(root, existing)
      return existing
    }
    if (this.sessions.size >= MAX_SESSIONS) {
      const oldestIdle = [...this.sessions].find(([, entry]) => entry.active === 0)
      if (!oldestIdle) {
        return
      }
      this.remove(...oldestIdle)
    }
    const entry: SessionEntry = {
      session: resolveJavaAnalyzer()
        .then((binary) => {
          if (!binary || this.sessions.get(root) !== entry) {
            return null
          }
          return new JavaAnalyzerSession(binary, root, () => this.remove(root, entry))
        })
        .catch(() => null),
      active: 0
    }
    this.sessions.set(root, entry)
    return entry
  }

  async warm(root: string): Promise<void> {
    await this.use(root, () => Promise.resolve())
  }

  async resolve(root: string, request: JavaDefinitionRequest): Promise<JavaDefinition | null> {
    return (await this.use(root, (session) => session.resolve(request))) ?? null
  }

  async documentSymbols(
    root: string,
    request: JavaDocumentSymbolRequest
  ): Promise<JavaDocumentSymbol[]> {
    return (await this.use(root, (session) => session.documentSymbols(request))) ?? []
  }

  async hover(root: string, request: JavaHoverRequest): Promise<JavaHover | null> {
    if (this.disposed) {
      return null
    }
    // Hover never spawns a new session or evicts another workspace's warm session.
    const entry = this.sessions.get(root)
    if (!entry) {
      return null
    }
    const session = await entry.session
    if (!session || !session.isReady) {
      return null
    }
    return session.hover(request).catch(() => null)
  }

  cancelHover(requestId?: string): void {
    for (const entry of this.sessions.values()) {
      void entry.session.then((session) => {
        if (session && !session.closed) {
          session.cancelHover(requestId)
        }
      })
    }
  }

  private async use<T>(
    root: string,
    run: (session: JavaAnalyzerSession) => Promise<T>
  ): Promise<T | null> {
    const entry = this.get(root)
    if (!entry) {
      return null
    }
    clearTimeout(entry.idleTimer)
    entry.active++
    try {
      const session = await entry.session
      return session && !session.closed ? await run(session) : null
    } catch {
      return null
    } finally {
      entry.active--
      if (entry.active === 0 && this.sessions.get(root) === entry) {
        entry.idleTimer = setTimeout(() => this.remove(root, entry), IDLE_MS)
        entry.idleTimer.unref()
      }
    }
  }

  dispose(): void {
    this.disposed = true
    for (const [root, entry] of this.sessions) {
      this.remove(root, entry)
    }
  }
}
