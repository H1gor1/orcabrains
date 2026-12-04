export const MAX_JAVA_DEFINITION_SOURCE_LENGTH = 512 * 1024

export type JavaDefinitionRequest = {
  worktreeId: string
  relativePath: string
  text: string
  offset: number
}

export type JavaDefinition = {
  relativePath: string
  librarySource?: true
  text: string
  start: number
  end: number
}

export type JavaDefinitionApi = {
  warmup(worktreeId: string): Promise<void>
  references(request: JavaDefinitionRequest): Promise<JavaDefinition[]>
  resolve(request: JavaDefinitionRequest): Promise<JavaDefinition | null>
}

export function isJavaDefinitionPath(path: string): boolean {
  return (
    path.endsWith('.java') &&
    !/[:\\]/.test(path) &&
    !path.includes('\0') &&
    path.split('/').every((segment) => segment && segment !== '..' && segment !== '.')
  )
}
