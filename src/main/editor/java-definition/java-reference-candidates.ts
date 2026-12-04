import { isJavaDefinitionPath } from '../../../shared/editor-language/java-definition-contract'
import { runBundledRipgrepTextSearch } from '../../ripgrep/bundled-ripgrep-text-search'

export function javaIdentifierAt(text: string, offset: number): string | undefined {
  const start = text.slice(0, offset).match(/[\p{ID_Continue}$\p{Sc}\p{Pc}]+$/u)?.[0] ?? ''
  const end = text.slice(offset).match(/^[\p{ID_Continue}$\p{Sc}\p{Pc}]+/u)?.[0] ?? ''
  return start + end || undefined
}

export async function javaReferenceCandidates(root: string, query: string): Promise<string[]> {
  const result = await runBundledRipgrepTextSearch({
    rootPath: root,
    resultRootPath: root,
    options: { rootPath: root, query, caseSensitive: true, includePattern: '*.java' },
    signal: AbortSignal.timeout(3_000),
    onSpawn: () => () => {}
  }).catch(() => null)
  return (result?.files ?? [])
    .map((file) => file.relativePath.replaceAll('\\', '/'))
    .filter(isJavaDefinitionPath)
    .slice(0, 160)
}
