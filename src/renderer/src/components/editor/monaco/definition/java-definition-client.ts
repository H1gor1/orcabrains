import type { CancellationToken, editor, IPosition, languages } from 'monaco-editor'
import {
  MAX_JAVA_DEFINITION_SOURCE_LENGTH,
  type JavaDocumentSymbol
} from '../../../../../../shared/editor-language/java-definition-contract'
import type { acquireDefinitionProject } from './monaco-definition-files'
import { DEFINITION_PROJECT_ROOT, type ProjectDefinition } from './typescript-definition-protocol'

const JAVA_HOVER_DEBOUNCE_MS = 150

let activeDefinitionLookups = 0
let nextHoverRequestSeq = 0
let activeHover: {
  id: string
  cancel: () => void
} | null = null

function cancelActiveHover(): void {
  if (!activeHover) {
    return
  }
  const current = activeHover
  activeHover = null
  current.cancel()
}

function toMonacoDocumentSymbol(symbol: JavaDocumentSymbol): languages.DocumentSymbol {
  return {
    name: symbol.name,
    detail: symbol.detail,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: JavaAnalyzerSession clamps kind to [0, 25], matching Monaco SymbolKind values.
    kind: symbol.kind as languages.SymbolKind,
    tags: [],
    range: symbol.range,
    selectionRange: symbol.selectionRange,
    ...(symbol.children && symbol.children.length > 0
      ? { children: symbol.children.map(toMonacoDocumentSymbol) }
      : {})
  }
}

export function warmJavaDefinitions(project: ReturnType<typeof acquireDefinitionProject>): void {
  const context = project?.operation.context
  if (context?.target.kind === 'local' && context.expectedExecutionHostId === 'local') {
    void window.api.javaDefinition?.warmup(context.worktreeId).catch(() => {})
  }
}

export async function requestJavaDefinitions(
  project: NonNullable<ReturnType<typeof acquireDefinitionProject>>,
  model: editor.ITextModel,
  position: IPosition,
  token: CancellationToken,
  references = false
): Promise<ProjectDefinition[]> {
  const api = window.api.javaDefinition
  const { context } = project.operation
  if (
    !api ||
    context.target.kind !== 'local' ||
    context.expectedExecutionHostId !== 'local' ||
    model.getValueLength() > MAX_JAVA_DEFINITION_SOURCE_LENGTH ||
    token.isCancellationRequested
  ) {
    return []
  }
  cancelActiveHover()
  activeDefinitionLookups += 1
  try {
    const request = {
      worktreeId: context.worktreeId,
      relativePath: project.relativePath,
      text: model.getValue(),
      offset: model.getOffsetAt(position)
    }
    const definitions = references ? await api.references(request) : [await api.resolve(request)]
    if (token.isCancellationRequested) {
      return []
    }
    return definitions.flatMap((definition) => {
      if (!definition) {
        return []
      }
      const { relativePath, text, start, end, librarySource } = definition
      const lines = text.slice(0, start).split(/\r\n|[\r\n]/)
      const startColumn = (lines.at(-1)?.length ?? 0) + 1
      const endLines = text.slice(start, end).split(/\r\n|[\r\n]/)
      return [
        {
          fileName: `${librarySource ? '/java-library' : DEFINITION_PROJECT_ROOT}/${relativePath}`,
          librarySource,
          text,
          range: {
            startLineNumber: lines.length,
            startColumn,
            endLineNumber: lines.length + endLines.length - 1,
            endColumn:
              endLines.length === 1 ? startColumn + end - start : endLines.at(-1)!.length + 1
          }
        }
      ]
    })
  } finally {
    activeDefinitionLookups -= 1
  }
}

export async function requestJavaHover(
  project: NonNullable<ReturnType<typeof acquireDefinitionProject>>,
  model: editor.ITextModel,
  position: IPosition,
  token: CancellationToken,
  debounceMs = JAVA_HOVER_DEBOUNCE_MS
): Promise<languages.Hover | null> {
  const api = window.api.javaDefinition
  const { context } = project.operation
  if (
    !api?.hover ||
    activeDefinitionLookups > 0 ||
    context.target.kind !== 'local' ||
    context.expectedExecutionHostId !== 'local' ||
    model.getValueLength() > MAX_JAVA_DEFINITION_SOURCE_LENGTH ||
    token.isCancellationRequested
  ) {
    return null
  }
  const sourceVersion = model.getVersionId()
  const requestId = `java-hover-${++nextHoverRequestSeq}`
  cancelActiveHover()

  let cancelled = false
  let ipcStarted = false
  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  let resolveDebounce: ((proceed: boolean) => void) | null = null

  const cancel = (): void => {
    if (cancelled) {
      return
    }
    cancelled = true
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
    if (resolveDebounce) {
      const done = resolveDebounce
      resolveDebounce = null
      done(false)
    }
    if (ipcStarted) {
      api.cancelHover?.(requestId)
    }
  }

  const hoverEntry = { id: requestId, cancel }
  activeHover = hoverEntry
  const tokenSub = token.onCancellationRequested(cancel)
  try {
    if (debounceMs > 0) {
      const proceed = await new Promise<boolean>((resolve) => {
        resolveDebounce = resolve
        debounceTimer = setTimeout(() => {
          debounceTimer = null
          resolveDebounce = null
          resolve(true)
        }, debounceMs)
      })
      if (!proceed) {
        return null
      }
    }
    if (
      cancelled ||
      token.isCancellationRequested ||
      activeDefinitionLookups > 0 ||
      activeHover !== hoverEntry ||
      model.isDisposed() ||
      model.getVersionId() !== sourceVersion
    ) {
      return null
    }
    ipcStarted = true
    const hover = await api.hover({
      worktreeId: context.worktreeId,
      relativePath: project.relativePath,
      text: model.getValue(),
      offset: model.getOffsetAt(position),
      requestId
    })
    if (
      !hover ||
      cancelled ||
      token.isCancellationRequested ||
      activeHover !== hoverEntry ||
      model.isDisposed() ||
      model.getVersionId() !== sourceVersion
    ) {
      return null
    }
    return {
      ...(hover.range ? { range: hover.range } : {}),
      contents: [{ value: hover.markdown, isTrusted: false, supportThemeIcons: false }]
    }
  } finally {
    tokenSub.dispose()
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
    }
    if (activeHover === hoverEntry) {
      activeHover = null
    }
  }
}

export async function requestJavaDocumentSymbols(
  project: NonNullable<ReturnType<typeof acquireDefinitionProject>>,
  model: editor.ITextModel,
  token: CancellationToken
): Promise<languages.DocumentSymbol[]> {
  const api = window.api.javaDefinition
  const { context } = project.operation
  if (
    !api?.documentSymbols ||
    context.target.kind !== 'local' ||
    context.expectedExecutionHostId !== 'local' ||
    model.getValueLength() > MAX_JAVA_DEFINITION_SOURCE_LENGTH ||
    token.isCancellationRequested
  ) {
    return []
  }
  const sourceVersion = model.getVersionId()
  const symbols = await api.documentSymbols({
    worktreeId: context.worktreeId,
    relativePath: project.relativePath,
    text: model.getValue()
  })
  if (
    token.isCancellationRequested ||
    model.isDisposed() ||
    model.getVersionId() !== sourceVersion
  ) {
    return []
  }
  return symbols.map(toMonacoDocumentSymbol)
}
