import { constants } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import {
  isJavaDefinitionPath,
  MAX_JAVA_DEFINITION_SOURCE_LENGTH,
  type JavaDefinition,
  type JavaDefinitionRequest
} from '../../../shared/editor-language/java-definition-contract'
import {
  isDescendantOrEqualExact,
  isENOENT
} from '../../filesystem/local-file-io/filesystem-path-containment'
import {
  LOCAL_READ_OPEN_FLAGS,
  readLocalFileBounded
} from '../../filesystem/local-file-io/local-regular-file-read'

type LspPosition = { line: number; character: number }

function javaAnalyzerLibraryRoot(): string {
  // Match the analyzer's dirs::cache_dir layout on each platform.
  const home = homedir()
  const xdgCache = process.env.XDG_CACHE_HOME
  const localAppData = process.env.LOCALAPPDATA
  const cache =
    process.platform === 'win32'
      ? localAppData && isAbsolute(localAppData)
        ? localAppData
        : join(home, 'AppData', 'Local')
      : process.platform === 'darwin'
        ? join(home, 'Library', 'Caches')
        : xdgCache && isAbsolute(xdgCache)
          ? xdgCache
          : join(home, '.cache')
  return join(cache, 'java-analyzer', 'sources')
}

const locationSchema = z.lazy(() => {
  const position = z.object({ line: z.int().nonnegative(), character: z.int().nonnegative() })
  const range = z.object({ start: position, end: position })
  return z.union([
    z.object({ uri: z.string(), range }),
    z.object({ targetUri: z.string(), targetSelectionRange: range }).transform((location) => ({
      uri: location.targetUri,
      range: location.targetSelectionRange
    }))
  ])
})

export async function javaAnalyzerSourcePath(root: string, relativePath: string): Promise<string> {
  const path = resolve(root, relativePath)
  if (
    !isJavaDefinitionPath(relativePath) ||
    relative(await realpath(dirname(path)), dirname(path))
  ) {
    throw new Error('Invalid Java source path')
  }
  const stats = await lstat(path).catch((error: unknown) => {
    if (isENOENT(error)) {
      return null
    }
    throw error
  })
  if (stats && (!stats.isFile() || relative(await realpath(path), path))) {
    throw new Error('Invalid Java source alias')
  }
  return path
}

export function javaAnalyzerPosition(text: string, offset: number): LspPosition {
  const lines = text.slice(0, offset).split(/\r\n|[\r\n]/)
  return { line: lines.length - 1, character: lines.at(-1)!.length }
}

function offsetOf(text: string, { line, character }: LspPosition): number {
  const breaks = /\r\n|[\r\n]/g
  let start = 0
  for (let current = 0; current < line; current++) {
    if (breaks.exec(text) === null) {
      return -1
    }
    start = breaks.lastIndex
  }
  const end = breaks.exec(text)?.index ?? text.length
  return character <= end - start ? start + character : -1
}

async function readTarget(path: string): Promise<string> {
  const handle = await open(path, LOCAL_READ_OPEN_FLAGS | (constants.O_NOFOLLOW ?? 0))
  try {
    const stats = await handle.stat()
    if (!stats.isFile() || stats.size > MAX_JAVA_DEFINITION_SOURCE_LENGTH) {
      throw new Error('Invalid Java definition file')
    }
    const buffer = await readLocalFileBounded(handle, MAX_JAVA_DEFINITION_SOURCE_LENGTH, stats.size)
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } finally {
    await handle.close()
  }
}

export async function readJavaAnalyzerTarget(
  root: string,
  sourcePath: string,
  request: JavaDefinitionRequest,
  result: unknown,
  libraryRoot = javaAnalyzerLibraryRoot()
): Promise<JavaDefinition | null> {
  const locations = Array.isArray(result) ? result : [result]
  for (const value of locations.slice(0, 16)) {
    const location = locationSchema.safeParse(value)
    if (!location.success) {
      continue
    }
    const { uri, range } = location.data
    try {
      const path = fileURLToPath(uri)
      const libraryPath = relative(libraryRoot, path).split(sep).join('/')
      const librarySource =
        isDescendantOrEqualExact(path, libraryRoot) &&
        /^(src|stubs)\/[a-f0-9]{16}\//.test(libraryPath)
      if (!librarySource && !isDescendantOrEqualExact(path, root)) {
        continue
      }
      const relativePath = librarySource ? libraryPath : relative(root, path).split(sep).join('/')
      const target = await javaAnalyzerSourcePath(librarySource ? libraryRoot : root, relativePath)
      const text = target === sourcePath ? request.text : await readTarget(target)
      const start = offsetOf(text, range.start)
      const end = offsetOf(text, range.end)
      if (start >= 0 && end > start) {
        return { relativePath, text, start, end, ...(librarySource ? { librarySource: true } : {}) }
      }
    } catch {
      // The target may have moved or may refer to a generated source outside the workspace.
    }
  }
  return null
}
