export const MAX_EDITOR_ESLINT_SOURCE_LENGTH = 512 * 1024

export type EditorESLintRequest = {
  worktreeId: string
  relativePath: string
  text: string
}

export type EditorESLintDiagnostic = {
  severity: 1 | 2
  message: string
  ruleId?: string | null
  line: number
  column: number
  endLine?: number
  endColumn?: number
}

export type EditorESLintResult =
  | { kind: 'linted'; diagnostics: EditorESLintDiagnostic[]; total: number }
  | { kind: 'skipped'; message: string }
  | { kind: 'cancelled' }

export type EditorESLintApi = {
  run(request: EditorESLintRequest): Promise<EditorESLintResult>
}

export function isEditorESLintPath(path: string): boolean {
  return (
    /\.(?:[cm]?[jt]s|[jt]sx|vue|html)$/i.test(path) &&
    !/[:\\]/.test(path) &&
    !path.includes('\0') &&
    path.split('/').every((segment) => segment && segment !== '..' && segment !== '.')
  )
}
