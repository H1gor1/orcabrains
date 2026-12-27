import type {
  JavaDocumentSymbol,
  JavaHover,
  JavaRange
} from '../../../shared/editor-language/java-definition-contract'

const MAX_SYMBOL_DEPTH = 16

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isLspPosition(value: unknown): value is { line: number; character: number } {
  return isRecord(value) && typeof value.line === 'number' && typeof value.character === 'number'
}

function toJavaRange(value: unknown): JavaRange | undefined {
  if (!isRecord(value) || !isLspPosition(value.start) || !isLspPosition(value.end)) {
    return undefined
  }
  return {
    startLineNumber: Math.max(1, value.start.line + 1),
    startColumn: Math.max(1, value.start.character + 1),
    endLineNumber: Math.max(1, value.end.line + 1),
    endColumn: Math.max(1, value.end.character + 1)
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
  if (depth > MAX_SYMBOL_DEPTH || !isRecord(raw) || typeof raw.name !== 'string' || !raw.name) {
    return null
  }
  const locationRange = isRecord(raw.location) ? toJavaRange(raw.location.range) : undefined
  const range = toJavaRange(raw.range) ?? locationRange
  if (!range) {
    return null
  }
  const selectionRange = toJavaRange(raw.selectionRange) ?? range
  const detail = typeof raw.detail === 'string' ? raw.detail : ''
  const children = Array.isArray(raw.children)
    ? raw.children
        .map((child) => parseDocumentSymbol(child, depth + 1))
        .filter((child): child is JavaDocumentSymbol => child !== null)
    : undefined
  return {
    name: raw.name,
    detail,
    kind: toMonacoSymbolKind(raw.kind),
    range,
    selectionRange,
    ...(children && children.length > 0 ? { children } : {})
  }
}

function formatMarkedString(entry: unknown): string {
  if (typeof entry === 'string') {
    return entry
  }
  if (isRecord(entry) && typeof entry.value === 'string') {
    if (typeof entry.language === 'string' && entry.language) {
      return `\`\`\`${entry.language}\n${entry.value}\n\`\`\``
    }
    return entry.value
  }
  return ''
}

export function parseJavaHover(raw: unknown): JavaHover | null {
  if (!isRecord(raw)) {
    return null
  }
  const parts = Array.isArray(raw.contents)
    ? raw.contents.map(formatMarkedString).filter(Boolean)
    : [formatMarkedString(raw.contents)].filter(Boolean)
  const markdown = parts.join('\n\n').trim()
  if (!markdown) {
    return null
  }
  const range = toJavaRange(raw.range)
  return range ? { markdown, range } : { markdown }
}
