import type { DirEntry } from '../../../../../shared/file-listing/directory-entry'
import {
  assertFileWriteApplied,
  missingOrIdenticalPrecondition
} from '../../../../../shared/file-write/file-write-disk-precondition'
import { joinPath } from '@/lib/path'
import {
  createRuntimePath,
  writeRuntimeFile
} from '@/runtime/files/mutations/runtime-file-mutation-client'
import { readRuntimeDirectory } from '@/runtime/files/reads/runtime-directory-read'
import type { RuntimeFileOperationArgs } from '@/runtime/files/runtime-file-client-types'
import type { ProjectModule } from './discover-project-modules'
import {
  buildIntelliJProjectFiles,
  readIntelliJModuleDirectory,
  readIntelliJModuleFiles,
  type IntelliJSourceRoot
} from './intellij-project-files'

const IDEA_DIRECTORY = '.idea'
const MODULES_FILE = '.idea/modules.xml'
const MODULE_FILE_LIMIT = 250
const DIRECTORY_LIMIT = 500
const PATH_DEPTH_LIMIT = 30
const JAVA_SOURCE_SETS = ['main', 'test'] as const

export type IntelliJProjectModule = Omit<ProjectModule, 'kind'> & { kind: 'IntelliJ' }

function splitPath(path: string): [parent: string, name: string] {
  const separator = path.lastIndexOf('/')
  return [path.slice(0, Math.max(0, separator)), path.slice(separator + 1)]
}

type MetadataFiles = {
  directory: (path: string) => Promise<DirEntry[]>
  manifest: (path: string) => Promise<string>
}

export async function discoverIntelliJModules(
  files: MetadataFiles,
  signal: AbortSignal
): Promise<{
  modules: IntelliJProjectModule[]
  incomplete: boolean
  hasIntelliJMetadata: boolean
}> {
  const directories = new Set<string>()

  async function entryAt(path: string): Promise<DirEntry | undefined> {
    if (path.split('/').length > PATH_DEPTH_LIMIT) {
      return
    }
    const [parent, name] = splitPath(path)
    if (parent && !(await isDirectory(parent))) {
      return
    }
    signal.throwIfAborted()
    if (!directories.has(parent) && directories.size >= DIRECTORY_LIMIT) {
      return
    }
    directories.add(parent)
    return (await files.directory(parent)).find((entry) => entry.name === name)
  }

  async function isDirectory(path: string): Promise<boolean> {
    if (!path) {
      return true
    }
    const entry = await entryAt(path)
    return entry?.isDirectory === true && !entry.isSymlink
  }

  const modules: IntelliJProjectModule[] = []
  let hasIntelliJMetadata = false
  let incomplete = false
  try {
    const idea = await entryAt(IDEA_DIRECTORY)
    if (!idea) {
      return { modules, incomplete, hasIntelliJMetadata }
    }
    if (!idea.isDirectory || idea.isSymlink) {
      return { modules, incomplete: true, hasIntelliJMetadata: true }
    }
    const registration = await entryAt(MODULES_FILE)
    hasIntelliJMetadata = Boolean(registration)
    if (!registration || registration.isDirectory || registration.isSymlink) {
      return { modules, incomplete: hasIntelliJMetadata, hasIntelliJMetadata }
    }
    const descriptors = readIntelliJModuleFiles(await files.manifest(MODULES_FILE))
    if (!descriptors) {
      return { modules, incomplete: true, hasIntelliJMetadata }
    }
    incomplete = descriptors.length > MODULE_FILE_LIMIT
    const limit = Math.min(descriptors.length, MODULE_FILE_LIMIT)
    for (let index = 0; index < limit; index += 6) {
      const batch = await Promise.all(
        descriptors.slice(index, Math.min(index + 6, limit)).map(async (moduleFile) => {
          try {
            const entry = await entryAt(moduleFile)
            if (!entry || entry.isDirectory || entry.isSymlink) {
              return null
            }
            const directory = readIntelliJModuleDirectory(
              await files.manifest(moduleFile),
              moduleFile
            )
            return directory !== null && (await isDirectory(directory))
              ? {
                  kind: 'IntelliJ' as const,
                  name: entry.name.slice(0, -4),
                  directory,
                  commands: []
                }
              : null
          } catch {
            signal.throwIfAborted()
            return null
          }
        })
      )
      for (const module of batch) {
        if (module) {
          modules.push(module)
        } else {
          incomplete = true
        }
      }
    }
  } catch {
    signal.throwIfAborted()
    incomplete = true
  }
  return { modules, incomplete, hasIntelliJMetadata }
}

export async function generateIntelliJMetadata(
  context: RuntimeFileOperationArgs,
  modules: readonly ProjectModule[]
): Promise<'generated' | 'exists'> {
  const root = context.worktreePath
  if (!root) {
    throw new Error('The workspace directory is unavailable.')
  }
  const listings = new Map<string, Promise<DirEntry[]>>()
  const fullPath = (path: string) => joinPath(root, path)

  function list(path: string): Promise<DirEntry[]> {
    const cached = listings.get(path)
    if (cached) {
      return cached
    }
    const pending = readRuntimeDirectory(context, fullPath(path), { followSymlinks: false })
    listings.set(path, pending)
    return pending
  }

  async function listExistingDirectory(path: string): Promise<DirEntry[]> {
    if (!path) {
      return list(path)
    }
    const [parent, name] = splitPath(path)
    const siblings = await listExistingDirectory(parent)
    return siblings.some((entry) => entry.name === name && entry.isDirectory && !entry.isSymlink)
      ? list(path)
      : []
  }

  async function ensureDirectory(path: string): Promise<void> {
    if (!path || listings.has(path)) {
      return
    }
    const [parent, name] = splitPath(path)
    await ensureDirectory(parent)
    const siblings = await list(parent)
    const existing = siblings.find((entry) => entry.name === name)
    if (!existing) {
      await createRuntimePath(context, fullPath(path), 'directory')
    } else if (!existing.isDirectory || existing.isSymlink) {
      throw new Error(path)
    }
    await list(path)
  }

  const idea = (await list('')).find((entry) => entry.name === IDEA_DIRECTORY)
  if (idea && (!idea.isDirectory || idea.isSymlink)) {
    throw new Error(IDEA_DIRECTORY)
  }
  if (idea && (await list(IDEA_DIRECTORY)).some((entry) => entry.name === 'modules.xml')) {
    return 'exists'
  }
  const javaDirectories = [
    ...new Set(
      modules.filter((module) => module.kind !== 'JavaScript').map((module) => module.directory)
    )
  ]
  const sourceRoots = new Map<string, IntelliJSourceRoot[]>()
  for (let index = 0; index < javaDirectories.length; index += 4) {
    await Promise.all(
      javaDirectories.slice(index, index + 4).map(async (directory) => {
        const roots = await Promise.all(
          JAVA_SOURCE_SETS.map(async (sourceSet) => {
            const relativePath = `src/${sourceSet}`
            const entries = await listExistingDirectory(
              directory ? `${directory}/${relativePath}` : relativePath
            )
            return entries
              .filter(
                ({ name, isDirectory, isSymlink }) =>
                  isDirectory && !isSymlink && ['java', 'kotlin', 'resources'].includes(name)
              )
              .map(({ name }): IntelliJSourceRoot => ({
                directory: `${relativePath}/${name}`,
                type:
                  name === 'resources'
                    ? sourceSet === 'test'
                      ? 'java-test-resource'
                      : 'java-resource'
                    : sourceSet === 'test'
                      ? 'java-test'
                      : 'java'
              }))
              .sort((a, b) => a.directory.localeCompare(b.directory, 'en'))
          })
        )
        sourceRoots.set(directory, roots.flat())
      })
    )
  }
  const files = buildIntelliJProjectFiles(modules, sourceRoots)
  if (files.length <= 1) {
    throw new Error('No module directories can be exported to IntelliJ.')
  }
  for (const { path, content } of files) {
    const [parent, name] = splitPath(path)
    await ensureDirectory(parent)
    const existing = (await list(parent)).find((entry) => entry.name === name)
    if (existing && (existing.isSymlink || existing.isDirectory)) {
      throw new Error(path)
    }
    assertFileWriteApplied(
      await writeRuntimeFile(
        context,
        fullPath(path),
        content,
        undefined,
        missingOrIdenticalPrecondition(content)
      )
    )
  }
  return 'generated'
}
