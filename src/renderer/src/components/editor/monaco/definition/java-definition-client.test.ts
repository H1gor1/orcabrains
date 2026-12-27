// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CancellationToken, editor, IPosition } from 'monaco-editor'
import type { JavaDefinitionApi } from '../../../../../../shared/editor-language/java-definition-contract'
import {
  requestJavaDefinitions,
  requestJavaDocumentSymbols,
  requestJavaHover
} from './java-definition-client'

type FakeProject = Parameters<typeof requestJavaHover>[0]

function makeProject(): FakeProject {
  const project = {
    relativePath: 'src/main/java/com/example/App.java',
    fileName: '/workspace/src/main/java/com/example/App.java',
    caseSensitive: true,
    operation: {
      context: {
        worktreeId: 'wt-1',
        target: { kind: 'local' },
        expectedExecutionHostId: 'local'
      }
    }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal test double supplying only the fields read by java-definition-client.
  return project as unknown as FakeProject
}

function makeModel(versionRef: { value: number }): editor.ITextModel {
  const text = 'public class App { void run() { greet(); } void greet() {} }'
  const model = {
    getValue: () => text,
    getValueLength: () => text.length,
    getOffsetAt: () => 33,
    getVersionId: () => versionRef.value,
    isDisposed: () => false
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: minimal Monaco model stub for java-definition-client unit test.
  return model as unknown as editor.ITextModel
}

function makeToken(): { token: CancellationToken; cancel: () => void } {
  const listeners: ((e: unknown) => unknown)[] = []
  let cancelled = false
  const token: CancellationToken = {
    get isCancellationRequested() {
      return cancelled
    },
    onCancellationRequested(listener: (e: unknown) => unknown) {
      listeners.push(listener)
      return { dispose: () => {} }
    }
  }
  return {
    token,
    cancel: () => {
      cancelled = true
      for (const l of listeners) {
        l(undefined)
      }
    }
  }
}

const pos: IPosition = { lineNumber: 1, column: 34 }

describe('java-definition-client hover and outline guards', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    Reflect.deleteProperty(window, 'api')
  })

  it('debounces hover, cancels prior hover when a definition starts, and drops stale versions', async () => {
    vi.useFakeTimers()
    const cancelHover = vi.fn()
    const hoverDeferred = Promise.withResolvers<{ markdown: string } | null>()
    const defDeferred = Promise.withResolvers<null>()
    const api: JavaDefinitionApi = {
      warmup: vi.fn(async () => {}),
      references: vi.fn(async () => []),
      resolve: vi.fn(() => defDeferred.promise),
      hover: vi.fn(() => hoverDeferred.promise),
      cancelHover,
      documentSymbols: vi.fn(async () => [])
    }
    Reflect.set(window, 'api', { javaDefinition: api })

    const version = { value: 1 }
    const model = makeModel(version)
    const project = makeProject()

    // 1) Hover cancelled during debounce never calls IPC.
    const t1 = makeToken()
    const p1 = requestJavaHover(project, model, pos, t1.token, 150)
    vi.advanceTimersByTime(50)
    t1.cancel()
    expect(await p1).toBeNull()
    expect(api.hover).not.toHaveBeenCalled()

    // 2) Hover in flight is cancelled via cancelHover when a definition request starts.
    const t2 = makeToken()
    const p2 = requestJavaHover(project, model, pos, t2.token, 150)
    vi.advanceTimersByTime(150)
    await Promise.resolve()
    expect(api.hover).toHaveBeenCalledTimes(1)

    const tDef = makeToken()
    const defPromise = requestJavaDefinitions(project, model, pos, tDef.token)
    expect(cancelHover).toHaveBeenCalledTimes(1)

    // 3) Hover arriving while definition is active is skipped immediately.
    const t3 = makeToken()
    expect(await requestJavaHover(project, model, pos, t3.token, 0)).toBeNull()
    expect(api.hover).toHaveBeenCalledTimes(1)

    hoverDeferred.resolve({ markdown: '```java\nvoid greet()\n```' })
    defDeferred.resolve(null)
    expect(await p2).toBeNull()
    expect(await defPromise).toEqual([])

    // 4) Stale document version drops hover and outline results.
    const hoverStale = Promise.withResolvers<{ markdown: string } | null>()
    vi.mocked(api.hover).mockReturnValueOnce(hoverStale.promise)
    const t4 = makeToken()
    const p4 = requestJavaHover(project, model, pos, t4.token, 0)
    version.value = 2
    hoverStale.resolve({ markdown: 'stale' })
    expect(await p4).toBeNull()

    const symStale =
      Promise.withResolvers<Awaited<ReturnType<JavaDefinitionApi['documentSymbols']>>>()
    vi.mocked(api.documentSymbols).mockReturnValueOnce(symStale.promise)
    const t5 = makeToken()
    const p5 = requestJavaDocumentSymbols(project, model, t5.token)
    version.value = 3
    symStale.resolve([
      {
        name: 'App',
        detail: '',
        kind: 4,
        range: { startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 60 },
        selectionRange: { startLineNumber: 1, startColumn: 14, endLineNumber: 1, endColumn: 17 }
      }
    ])
    expect(await p5).toEqual([])
  })
})
