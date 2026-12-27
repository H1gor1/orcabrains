import type {
  JavaDocumentSymbol,
  JavaHover,
  JavaRange
} from '../../../shared/editor-language/java-definition-contract'

const MAX_SYMBOL_DEPTH = 16

type LspPosition = { line: number; character: number }
type LspRange = { start: LspPosition; end: LspPosition }
type LspDocumentSymbol = {
  name?: unknown
  detail?: unknown
  kind?: unknown
  range?: unknown
  selectionRange?: unknown
  children?: unknown
}
type LspSymbolInformation = {
  name?: unknown
  kind?: unknown
  location?: { range?: unknown }
}
type LspHover = {
  contents?: unknown
  range?: unknown
}

function isLspPosition(value: unknown): value is LspPosition {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as LspPosition).line === 'number' &&
    typeof (value as LspPosition).character === 'number'
  )
}

function toJavaRange(value: unknown): JavaRange | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined
  }
  const range = value as LspRange
  if (!isLspPosition(range.start) || !isLspPosition(range.end)) {
    return undefined
  }
  return {
    startLineNumber: Math.max(1, range.start.line + 1),
    startColumn: Math.max(1, range.start.character + 1),
    endLineNumber: Math.max(1, range.end.line + 1),
    endColumn: Math.max(1, range.end.character + 1)
  }
}

function toMonacoSymbolKind(lspKind: unknown): number {
  const num = typeof lspKind === 'number' && Number.isInteger(lspKind) ? lspKind - 1 : 0
  return Math.max(0, Math.min(25, num))
}

export function parseJavaDocumentSymbols(raw: unknown): JavaDocumentSymbol[] {
  if (!Array.isArray(raw)) {
    return []
  }
  return raw
    .map((entry) => parseDocumentSymbol(entry, 0))
    .filter((entry): entry is JavaDocumentSymbol => entry !== null)
}

function parseDocumentSymbol(raw: unknown, depth: number): JavaDocumentSymbol | null {
  if (depth > MAX_SYMBOL_DEPTH || typeof raw !== 'object' || raw === null) {
    return null
  }
  const sym = raw as LspDocumentSymbol & LspSymbolInformation
  if (typeof sym.name !== 'string' || !sym.name) {
    return null
  }
  const range = toJavaRange(sym.range) ?? toJavaRange(sym.location?.range)
  if (!range) {
    return null
  }
  const selectionRange = toJavaRange(sym.selectionRange) ?? range
  const detail = typeof sym.detail === 'string' ? sym.detail : ''
  const children = Array.isArray(sym.children)
    ? sym.children
        .map((child) => parseDocumentSymbol(child, depth + 1))
        .filter((child): child is JavaDocumentSymbol => child !== null)
    : undefined
  return {
    name: sym.name,
    detail,
    kind: toMonacoSymbolKind(sym.kind),
    range,
    selectionRange,
    ...(children && children.length > 0 ? { children } : {})
  }
}

function formatMarkedString(entry: unknown): string {
  if (typeof entry === 'string') {
    return entry
  }
  if (typeof entry === 'object' && entry !== null) {
    const obj = entry as { language?: unknown; value?: unknown }
    if (typeof obj.value === 'string') {
      if (typeof obj.language === 'string' && obj.language) {
        return `\`\`\`${obj.language}\n${obj.value}\n\`\`\``
      }
      return obj.value
    }
  }
  return ''
}

export function parseJavaHover(raw: unknown): JavaHover | null {
  if (typeof raw !== 'object' || raw === null) {
    return null
  }
  const hover = raw as LspHover
  const parts = Array.isArray(hover.contents)
    ? hover.contents.map(formatMarkedString).filter(Boolean)
    : [formatMarkedString(hover.contents)].filter(Boolean)
  const markdown = parts.join('\n\n').trim()
  if (!markdown) {
    return null
  }
  const range = toJavaRange(hover.range)
  return range ? { markdown, range } : { markdown }
}
