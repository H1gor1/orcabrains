import type { Dirent } from 'node:fs'
import { readdir, realpath, stat } from 'node:fs/promises'
import { basename, join, relative, resolve } from 'node:path'
import { isMap, isScalar, parseDocument } from 'yaml'
import {
  openLocalRegularFile,
  readLocalFileBounded
} from '../filesystem/local-file-io/local-regular-file-read'
import { isDescendantOrEqualExact } from '../filesystem/local-file-io/filesystem-path-containment'

const IGNORED_SUBDIRS = new Set(['node_modules', '.git', 'target', 'build', 'dist'])

const COMPOSE_FILE_PATTERN =
  /^(?:(?:docker-)?compose(?:\.[^./\\][^/\\]*)?\.ya?ml|docker-development\.yml|docker-dev\.yml)$/i

const BASE_COMPOSE_FILE_PATTERN = /^(?:docker-)?compose\.ya?ml$/i
const OVERRIDE_COMPOSE_FILE_PATTERN = /^(?:docker-)?compose\.override\.ya?ml$/i

export type DiscoveredComposeFile = {
  filePath: string
  dirPath: string
  relativePath: string
  fileName: string
}

export type DiscoveredComposeGroup = {
  project: string
  name: string
  configFiles: string[]
  workingDir: string
}

export function isComposeManifestName(fileName: string): boolean {
  return COMPOSE_FILE_PATTERN.test(fileName)
}

export function sanitizeComposeProjectName(raw: string): string {
  const normalized = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
    .replace(/[-_]+$/, '')
  if (!normalized) {
    return 'compose'
  }
  return normalized.slice(0, 128)
}

function variantSuffixForFile(fileName: string): string {
  const lower = fileName.toLowerCase()
  if (lower === 'docker-development.yml') {
    return 'development'
  }
  if (lower === 'docker-dev.yml') {
    return 'dev'
  }
  const match = lower.match(/^(?:docker-)?compose\.([^/\\]+)\.ya?ml$/)
  return match?.[1] ?? 'compose'
}

async function resolveContainedTarget(
  candidatePath: string,
  canonicalRoot: string
): Promise<string | null> {
  try {
    const canonical = resolve(await realpath(candidatePath))
    if (!isDescendantOrEqualExact(canonical, canonicalRoot)) {
      return null
    }
    return canonical
  } catch {
    return null
  }
}

async function collectComposeFilesInDir(
  dirPath: string,
  canonicalRoot: string,
  seenCanonicalFiles: Set<string>,
  results: DiscoveredComposeFile[],
  allowSubdirs: boolean,
  matchesManifest: (fileName: string) => boolean
): Promise<string[]> {
  let entries: Dirent[]
  try {
    entries = await readdir(dirPath, { withFileTypes: true })
  } catch {
    return []
  }

  const subdirs: string[] = []
  const sortedEntries = [...entries].sort((a, b) => a.name.localeCompare(b.name))

  for (const entry of sortedEntries) {
    const candidatePath = join(dirPath, entry.name)
    if (entry.isDirectory()) {
      if (allowSubdirs && !IGNORED_SUBDIRS.has(entry.name)) {
        subdirs.push(candidatePath)
      }
      continue
    }

    if (entry.isFile()) {
      if (!matchesManifest(entry.name)) {
        continue
      }
      const canonical = await resolveContainedTarget(candidatePath, canonicalRoot)
      if (!canonical || seenCanonicalFiles.has(canonical)) {
        continue
      }
      seenCanonicalFiles.add(canonical)
      results.push({
        filePath: canonical,
        dirPath,
        relativePath: relative(canonicalRoot, canonical) || entry.name,
        fileName: entry.name
      })
      continue
    }

    if (entry.isSymbolicLink()) {
      const canonical = await resolveContainedTarget(candidatePath, canonicalRoot)
      if (!canonical) {
        continue
      }
      try {
        const info = await stat(canonical)
        if (info.isDirectory()) {
          if (allowSubdirs && !IGNORED_SUBDIRS.has(entry.name)) {
            subdirs.push(canonical)
          }
        } else if (info.isFile() && matchesManifest(entry.name)) {
          if (!seenCanonicalFiles.has(canonical)) {
            seenCanonicalFiles.add(canonical)
            results.push({
              filePath: canonical,
              dirPath,
              relativePath: relative(canonicalRoot, canonical) || entry.name,
              fileName: entry.name
            })
          }
        }
      } catch {
        // Ignore broken symlinks.
      }
    }
  }

  return subdirs
}

export async function discoverWorkspaceComposeFiles(
  workspaceRoot: string,
  matchesManifest = isComposeManifestName
): Promise<DiscoveredComposeFile[]> {
  const canonicalRoot = resolve(await realpath(workspaceRoot))
  const seenCanonicalFiles = new Set<string>()
  const results: DiscoveredComposeFile[] = []

  const subdirs = await collectComposeFilesInDir(
    canonicalRoot,
    canonicalRoot,
    seenCanonicalFiles,
    results,
    true,
    matchesManifest
  )

  const seenDirs = new Set<string>([canonicalRoot])
  for (const subdir of subdirs) {
    const canonicalSubdir = await resolveContainedTarget(subdir, canonicalRoot)
    if (!canonicalSubdir || seenDirs.has(canonicalSubdir)) {
      continue
    }
    seenDirs.add(canonicalSubdir)
    await collectComposeFilesInDir(
      canonicalSubdir,
      canonicalRoot,
      seenCanonicalFiles,
      results,
      false,
      matchesManifest
    )
  }

  return results
}

export async function readComposeServices(
  filePath: string
): Promise<{ name: string; image?: string }[] | undefined> {
  try {
    const { handle, stats } = await openLocalRegularFile(filePath)
    try {
      const source = await readLocalFileBounded(handle, 8 * 1024 * 1024, stats.size)
      const document = parseDocument(source.toString('utf8'))
      const services = document.get('services', true)
      if (!document.errors.length && isMap(services)) {
        return services.items.flatMap(({ key, value }) => {
          if (!isScalar(key) || typeof key.value !== 'string') {
            return []
          }
          const image = isMap(value) ? value.get('image') : undefined
          return [{ name: key.value, image: typeof image === 'string' ? image : undefined }]
        })
      }
      return undefined
    } finally {
      await handle.close()
    }
  } catch {
    return undefined
  }
}

export async function readComposeServiceNames(filePath: string): Promise<string[] | undefined> {
  return (await readComposeServices(filePath))?.map(({ name }) => name)
}

export async function hasComposeServices(filePath: string): Promise<boolean> {
  return (await readComposeServiceNames(filePath)) !== undefined
}

function uniqueProjectName(base: string, usedProjects: Set<string>): string {
  const sanitized = sanitizeComposeProjectName(base)
  if (!usedProjects.has(sanitized)) {
    usedProjects.add(sanitized)
    return sanitized
  }
  for (let suffix = 2; suffix < 1000; suffix += 1) {
    const candidate = sanitizeComposeProjectName(`${sanitized}-${suffix}`)
    if (!usedProjects.has(candidate)) {
      usedProjects.add(candidate)
      return candidate
    }
  }
  return sanitized
}

export function groupDiscoveredComposeStacks(
  workspaceRoot: string,
  files: DiscoveredComposeFile[]
): DiscoveredComposeGroup[] {
  const byDir = new Map<string, DiscoveredComposeFile[]>()
  for (const file of files) {
    const bucket = byDir.get(file.dirPath)
    if (bucket) {
      bucket.push(file)
    } else {
      byDir.set(file.dirPath, [file])
    }
  }

  const rootBase = basename(workspaceRoot) || 'workspace'
  const usedProjects = new Set<string>()
  const groups: DiscoveredComposeGroup[] = []

  for (const [dirPath, dirFiles] of byDir) {
    const dirBase = basename(dirPath) || rootBase
    const baseFile = dirFiles.find((file) => BASE_COMPOSE_FILE_PATTERN.test(file.fileName))
    const overrideFile = dirFiles.find((file) => OVERRIDE_COMPOSE_FILE_PATTERN.test(file.fileName))
    const remaining = dirFiles.filter(
      (file) => file !== baseFile && !(baseFile && file === overrideFile)
    )
    const multipleInDir = (baseFile ? 1 : 0) + remaining.length > 1

    if (baseFile) {
      const configFiles = overrideFile
        ? [baseFile.filePath, overrideFile.filePath]
        : [baseFile.filePath]
      const project = uniqueProjectName(dirBase, usedProjects)
      groups.push({
        project,
        name: project,
        configFiles,
        workingDir: dirPath
      })
    }

    for (const file of remaining) {
      const rawName = multipleInDir ? `${dirBase}-${variantSuffixForFile(file.fileName)}` : dirBase
      const project = uniqueProjectName(rawName, usedProjects)
      groups.push({
        project,
        name: project,
        configFiles: [file.filePath],
        workingDir: dirPath
      })
    }
  }

  return groups
}
