export const MAX_JAVA_DEFINITION_SOURCE_LENGTH = 512 * 1024

export type JavaDefinitionRequest = {
  worktreeId: string
  relativePath: string
  text: string
  offset: number
}

export type JavaHoverRequest = JavaDefinitionRequest & {
  requestId?: string
}

export type JavaDocumentSymbolRequest = Omit<JavaDefinitionRequest, 'offset'>

export type JavaDefinition = {
  relativePath: string
  librarySource?: true
  text: string
  start: number
  end: number
}

/** 1-based range matching Monaco IRange coordinates. */
export type JavaRange = {
  startLineNumber: number
  startColumn: number
  endLineNumber: number
  endColumn: number
}

export type JavaHover = {
  markdown: string
  range?: JavaRange
}

export type JavaDocumentSymbol = {
  name: string
  detail: string
  /** 0-based Monaco SymbolKind (converted from 1-based LSP SymbolKind). */
  kind: number
  range: JavaRange
  selectionRange: JavaRange
  children?: JavaDocumentSymbol[]
}

export type JavaDefinitionApi = {
  warmup(worktreeId: string): Promise<void>
  references(request: JavaDefinitionRequest): Promise<JavaDefinition[]>
  resolve(request: JavaDefinitionRequest): Promise<JavaDefinition | null>
  hover(request: JavaHoverRequest): Promise<JavaHover | null>
  cancelHover(requestId: string): void
  documentSymbols(request: JavaDocumentSymbolRequest): Promise<JavaDocumentSymbol[]>
}

export function isJavaDefinitionPath(path: string): boolean {
  return (
    path.endsWith('.java') &&
    !/[:\\]/.test(path) &&
    !path.includes('\0') &&
    path.split('/').every((segment) => segment && segment !== '..' && segment !== '.')
  )
}
