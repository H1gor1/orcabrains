import { PrioritySemaphore } from '../../../../../shared/concurrency/priority-semaphore'
import type { DirEntry } from '../../../../../shared/file-listing/directory-entry'

type DiscoveryFiles = {
  directory: (path: string) => Promise<DirEntry[]>
  manifest: (path: string) => Promise<string>
}

const DIRECTORY_LIMIT = 250
const DIRECTORY_DEPTH_LIMIT = 30
const MANIFEST_LENGTH_LIMIT = 256 * 1024
const IO_CONCURRENCY = 8
const IGNORED_DIRECTORIES = new Set([
  'bower_components',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'out',
  'target'
])

type ProjectDirectory = {
  files: Set<string>
  children: Set<string>
}

export function projectChildPath(parent: string, child: string): string {
  return parent ? `${parent}/${child}` : child
}

export function projectParentPath(path: string): string {
  return path.slice(0, Math.max(0, path.lastIndexOf('/')))
}

function isScanDirectory(name: string): boolean {
  return (
    name.length > 0 &&
    !name.startsWith('.') &&
    !IGNORED_DIRECTORIES.has(name.toLowerCase()) &&
    !/[\\/:\r\n\0]/.test(name)
  )
}

export function createProjectDiscoveryFiles(files: DiscoveryFiles, signal?: AbortSignal) {
  const listings = new Map<string, Promise<ProjectDirectory | null>>()
  const manifests = new Map<string, Promise<string | null>>()
  const io = new PrioritySemaphore(IO_CONCURRENCY)
  let incomplete = false

  async function read<T>(operation: () => Promise<T>): Promise<T> {
    const release = await io.acquire(0, signal)
    try {
      signal?.throwIfAborted()
      const result = await operation()
      signal?.throwIfAborted()
      return result
    } finally {
      release()
    }
  }

  function list(path: string): Promise<ProjectDirectory | null> {
    signal?.throwIfAborted()
    const cached = listings.get(path)
    if (cached) {
      return cached
    }
    if (path && !path.split('/').every(isScanDirectory)) {
      return Promise.resolve(null)
    }
    if (listings.size >= DIRECTORY_LIMIT || path.split('/').length > DIRECTORY_DEPTH_LIMIT) {
      incomplete = true
      return Promise.resolve(null)
    }
    const parent = path ? list(projectParentPath(path)) : null
    if (listings.size >= DIRECTORY_LIMIT) {
      incomplete = true
      return Promise.resolve(null)
    }
    const pending = (async () => {
      // Check every ancestor from its parent listing so declarations cannot follow symlinks.
      if (parent && !(await parent)?.children.has(path.split('/').at(-1) ?? '')) {
        return null
      }
      try {
        const entries = await read(() => files.directory(path))
        const regular = entries.filter((entry) => !entry.isSymlink)
        return {
          files: new Set(regular.filter((entry) => !entry.isDirectory).map((entry) => entry.name)),
          children: new Set(
            regular
              .filter((entry) => entry.isDirectory && isScanDirectory(entry.name))
              .map((entry) => entry.name)
              .sort()
          )
        }
      } catch (error) {
        signal?.throwIfAborted()
        if (!path) {
          throw error
        }
        incomplete = true
        return null
      }
    })()
    listings.set(path, pending)
    return pending
  }

  function manifest(directory: string, name: string): Promise<string | null> {
    signal?.throwIfAborted()
    const path = projectChildPath(directory, name)
    const cached = manifests.get(path)
    if (cached) {
      return cached
    }
    const pending = (async () => {
      if (!(await list(directory))?.files.has(name)) {
        return null
      }
      try {
        const text = await read(() => files.manifest(path))
        if (text.length <= MANIFEST_LENGTH_LIMIT) {
          return text
        }
      } catch {
        signal?.throwIfAborted()
      }
      incomplete = true
      return null
    })()
    manifests.set(path, pending)
    return pending
  }

  return {
    list,
    manifest,
    markIncomplete: () => {
      incomplete = true
    },
    get incomplete() {
      return incomplete
    }
  }
}

export type ProjectDiscoveryFiles = ReturnType<typeof createProjectDiscoveryFiles>
