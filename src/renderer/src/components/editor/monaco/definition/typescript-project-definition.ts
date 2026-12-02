import ts from 'typescript-api'
import {
  DEFINITION_PROJECT_ROOT,
  MAX_DEFINITION_FILE_LENGTH,
  definitionRelativePath,
  type DefinitionRequest,
  type ProjectDefinition
} from './typescript-definition-protocol'

const MAX_READS = 256
const MAX_READS_PER_ROUND = 96
const MAX_ROUNDS = 12
const MAX_PROJECT_LENGTH = 4 * 1024 * 1024

export async function findTypeScriptProjectDefinitions(
  { fileName, text, offset, caseSensitive }: DefinitionRequest,
  readFiles: (fileNames: string[]) => Promise<(string | null)[] | null>
): Promise<ProjectDefinition[]> {
  if (!definitionRelativePath(fileName) || text.length > MAX_DEFINITION_FILE_LENGTH) {
    return []
  }
  const key = (path: string): string => (caseSensitive ? path : path.toLowerCase())
  const files = new Map<string, string | null>([[key(fileName), text]])
  const missing = new Map<string, string>()
  let totalLength = text.length
  let pendingProbes = 0
  const readFile = (path: string): string | undefined => {
    const canonical = key(path)
    const cached = files.get(canonical)
    if (cached === undefined && definitionRelativePath(path)) {
      pendingProbes++
      missing.set(canonical, path)
    }
    return cached ?? undefined
  }
  const fileExists = (path: string): boolean => readFile(path) !== undefined
  const host = { readFile, fileExists }
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const config = findConfig(fileName, host)
    // Let the compiler settle config inheritance and alias precedence before probing imports.
    const definitions = missing.size ? [] : findDefinitions(config, host)
    if (definitions.length || !missing.size) {
      return definitions
    }
    const budget = Math.min(MAX_READS_PER_ROUND, MAX_READS - files.size)
    if (budget <= 0) {
      return []
    }
    const paths = [...missing.values()]
      .sort((a, b) => Number(a.includes('/node_modules/')) - Number(b.includes('/node_modules/')))
      .slice(0, budget)
    missing.clear()
    const contents = await readFiles(paths)
    if (!contents) {
      return []
    }
    for (const [index, path] of paths.entries()) {
      const content = contents[index]?.replace(/^\uFEFF/, '') ?? null
      totalLength += content?.length ?? 0
      if (totalLength > MAX_PROJECT_LENGTH) {
        return []
      }
      files.set(key(path), content)
    }
  }
  return []

  function findDefinitions(config: string | undefined, fileHost: typeof host): ProjectDefinition[] {
    const parsed = config
      ? ts.getParsedCommandLineOfConfigFile(
          config,
          {},
          {
            ...fileHost,
            getCurrentDirectory: () => DEFINITION_PROJECT_ROOT,
            readDirectory: () => [],
            useCaseSensitiveFileNames: caseSensitive,
            onUnRecoverableConfigFileDiagnostic: () => {}
          }
        )
      : undefined
    if (missing.size) {
      return []
    }
    const service = ts.createLanguageService({
      ...fileHost,
      getCompilationSettings: () => ({
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        jsx: ts.JsxEmit.Preserve,
        resolveJsonModule: true,
        ...parsed?.options,
        allowJs: true,
        noLib: true,
        types: [],
        plugins: []
      }),
      resolveModuleNameLiterals: (literals, containingFile, redirected, options, sourceFile) =>
        literals.map((literal) => {
          const before = pendingProbes
          const resolved = ts.resolveModuleName(
            literal.text,
            containingFile,
            options,
            fileHost,
            undefined,
            redirected,
            ts.getModeForUsageLocation(sourceFile, literal, options)
          )
          // A later candidate cannot win until all earlier candidates have been checked.
          return before === pendingProbes ? resolved : { resolvedModule: undefined }
        }),
      getScriptFileNames: () => [fileName],
      getScriptVersion: () => '0',
      getScriptSnapshot: (path) => {
        const content = readFile(path)
        return content === undefined ? undefined : ts.ScriptSnapshot.fromString(content)
      },
      getCurrentDirectory: () => DEFINITION_PROJECT_ROOT,
      useCaseSensitiveFileNames: () => caseSensitive,
      getDefaultLibFileName: () => ''
    })
    try {
      const definitions = service.getDefinitionAtPosition(fileName, offset) ?? []
      return definitions.flatMap((definition) => {
        const content = files.get(key(definition.fileName))
        const source = service.getProgram()?.getSourceFile(definition.fileName)
        // An unresolved import can give back the local alias while the module is still loading.
        if (
          content == null ||
          !source ||
          (missing.size && definition.kind === ts.ScriptElementKind.alias)
        ) {
          return []
        }
        const { start, length } = definition.textSpan
        const from = source.getLineAndCharacterOfPosition(start)
        const to = source.getLineAndCharacterOfPosition(start + length)
        return [
          {
            fileName: definition.fileName,
            text: content,
            range: {
              startLineNumber: from.line + 1,
              startColumn: from.character + 1,
              endLineNumber: to.line + 1,
              endColumn: to.character + 1
            }
          }
        ]
      })
    } finally {
      service.dispose()
    }
  }
}

function findConfig(
  fileName: string,
  host: { fileExists: (fileName: string) => boolean }
): string | undefined {
  let parent = fileName.slice(0, fileName.lastIndexOf('/'))
  while (parent.startsWith(DEFINITION_PROJECT_ROOT)) {
    const tsconfig = `${parent}/tsconfig.json`
    if (host.fileExists(tsconfig)) {
      return tsconfig
    }
    const jsconfig = `${parent}/jsconfig.json`
    if (host.fileExists(jsconfig)) {
      return jsconfig
    }
    parent = parent.slice(0, parent.lastIndexOf('/'))
  }
  return undefined
}
