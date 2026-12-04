export const DEFINITION_PROJECT_ROOT = '/workspace'
export const MAX_DEFINITION_FILE_LENGTH = 512 * 1024

export type DefinitionRequest = {
  fileName: string
  text: string
  offset: number
  caseSensitive: boolean
}

export type ProjectDefinition = {
  librarySource?: true
  fileName: string
  text: string
  range: {
    startLineNumber: number
    startColumn: number
    endLineNumber: number
    endColumn: number
  }
}

export type DefinitionWorkerMessage =
  | { kind: 'read'; fileNames: string[] }
  | { kind: 'result'; definitions: ProjectDefinition[] }

export function definitionRelativePath(fileName: string): string | null {
  const prefix = `${DEFINITION_PROJECT_ROOT}/`
  if (!fileName.startsWith(prefix)) {
    return null
  }
  const relative = fileName.slice(prefix.length)
  return relative &&
    !/[:\\]/.test(relative) &&
    !relative.includes('\0') &&
    relative.split('/').every((segment) => segment && segment !== '..' && segment !== '.') &&
    /\.(?:[cm]?[jt]s|[jt]sx|jsonc?)$/i.test(relative)
    ? relative
    : null
}
