import type { ProjectDiscoveryFiles } from './project-discovery-files'
import { projectChildPath, projectParentPath } from './project-discovery-files'
import { readPackageManifest, workspaceRelativeDirectory } from './project-manifests'

const MAX_WORKSPACE_PATTERNS = 128
const MAX_GLOB_DIRECTORIES = 96
const MAX_GLOB_STATES = 4096
const GLOB_BATCH = 8

type WorkspacePattern = {
  segments: string[]
  exclude: boolean
  glob: boolean
}

function matchesWorkspaceSegment(pattern: string, name: string): boolean {
  let segment = 0
  let character = 0
  let star = -1
  let retry = 0
  while (character < name.length) {
    if (pattern[segment] === '*') {
      star = segment++
      retry = character
    } else if (pattern[segment] === '?' || pattern[segment] === name[character]) {
      segment++
      character++
    } else if (star === -1) {
      return false
    } else {
      segment = star + 1
      character = ++retry
    }
  }
  return /^\**$/.test(pattern.slice(segment))
}

function matchesWorkspacePath(pattern: WorkspacePattern, path: string[]): boolean {
  let matches = new Set([0])
  for (const segment of pattern.segments) {
    if (segment === '**') {
      const start = Math.min(...matches)
      matches = new Set(Array.from({ length: path.length - start + 1 }, (_, i) => start + i))
    } else {
      matches = new Set(
        [...matches]
          .filter((index) => index < path.length && matchesWorkspaceSegment(segment, path[index]))
          .map((index) => index + 1)
      )
    }
    if (!matches.size) {
      return false
    }
  }
  return matches.has(path.length)
}

export function readWorkspacePatterns(values: string[], markIncomplete: () => void) {
  if (values.length > MAX_WORKSPACE_PATTERNS) {
    markIncomplete()
  }
  const patterns: WorkspacePattern[] = []
  for (const value of values.slice(0, MAX_WORKSPACE_PATTERNS)) {
    const exclude = value.startsWith('!')
    const pattern = exclude ? value.slice(1) : value
    const path = workspaceRelativeDirectory(pattern)
    if (
      path === null ||
      pattern.length > 256 ||
      /[[\]{}]/.test(pattern) ||
      pattern.split(/[\\/]/).includes('..')
    ) {
      markIncomplete()
      continue
    }
    patterns.push({
      segments: path ? path.split('/') : [],
      exclude,
      glob: /[*?]/.test(path)
    })
  }
  return patterns
}

function included(patterns: WorkspacePattern[], path: string): boolean {
  const matching = patterns.findLast((pattern) => matchesWorkspacePath(pattern, path.split('/')))
  return Boolean(matching && !matching.exclude)
}

export function literalWorkspaceDirectories(directory: string, patterns: WorkspacePattern[]) {
  return new Set(
    patterns
      .filter((pattern) => !pattern.glob && !pattern.exclude)
      .map((pattern) => pattern.segments.join('/'))
      .filter((path) => path && included(patterns, path))
      .map((path) => projectChildPath(directory, path))
  )
}

export function createWorkspaceGlobDiscovery(files: ProjectDiscoveryFiles) {
  // Workspace globs share a smaller budget so they leave room for literal declarations.
  const directories = new Set<string>()
  let states = 0
  return async (directory: string, patterns: WorkspacePattern[]): Promise<Set<string>> => {
    const directoriesMatched = new Set<string>()
    for (const pattern of patterns.filter((entry) => entry.glob && !entry.exclude)) {
      const queue: { path: string; index: number }[] = []
      const seen = new Set<string>()
      function enqueue(path: string, index: number): void {
        const key = `${index}:${path}`
        if (seen.has(key)) {
          return
        }
        if (
          states >= MAX_GLOB_STATES ||
          (!directories.has(path) && directories.size >= MAX_GLOB_DIRECTORIES)
        ) {
          files.markIncomplete()
          return
        }
        states++
        directories.add(path)
        seen.add(key)
        queue.push({ path, index })
      }
      enqueue(directory, 0)
      for (let cursor = 0; cursor < queue.length; cursor += GLOB_BATCH) {
        const batch = queue.slice(cursor, cursor + GLOB_BATCH)
        const found = await Promise.all(
          batch.map(async ({ path, index }) => (pattern.segments[index] ? files.list(path) : null))
        )
        for (const [offset, { path, index }] of batch.entries()) {
          const segment = pattern.segments[index]
          if (!segment) {
            const local = path.slice(directory ? directory.length + 1 : 0)
            if (local && included(patterns, local)) {
              directoriesMatched.add(path)
            }
            continue
          }
          if (segment === '**') {
            enqueue(path, index + 1)
          }
          const listing = found[offset]
          if (listing) {
            for (const child of listing.children) {
              if (segment === '**' || matchesWorkspaceSegment(segment, child)) {
                enqueue(projectChildPath(path, child), segment === '**' ? index : index + 1)
              }
            }
          }
        }
      }
    }
    return directoriesMatched
  }
}

const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun'])

function localPackageManager(declared: string, names: Set<string>): string | undefined {
  if (PACKAGE_MANAGERS.has(declared)) {
    return declared
  }
  if (names.has('pnpm-workspace.yaml') || names.has('pnpm-lock.yaml')) {
    return 'pnpm'
  }
  if (names.has('yarn.lock')) {
    return 'yarn'
  }
  if (names.has('bun.lock') || names.has('bun.lockb')) {
    return 'bun'
  }
  if (names.has('package-lock.json') || names.has('npm-shrinkwrap.json')) {
    return 'npm'
  }
  return undefined
}

export function createJavaScriptProjectDiscovery(files: ProjectDiscoveryFiles) {
  const packages = new Map<string, Promise<ReturnType<typeof readPackageManifest>>>()
  function readPackage(directory: string) {
    const cached = packages.get(directory)
    if (cached) {
      return cached
    }
    const result = files.manifest(directory, 'package.json').then((text) => {
      return text === null ? null : readPackageManifest(text)
    })
    packages.set(directory, result)
    return result
  }

  const packageManagers = new Map<string, Promise<string>>()
  function packageManager(directory: string): Promise<string> {
    const cached = packageManagers.get(directory)
    if (cached) {
      return cached
    }
    const result = Promise.all([files.list(directory), readPackage(directory)]).then(
      ([listing, pkg]) => {
        const local = listing && localPackageManager(pkg?.packageManager ?? '', listing.files)
        return local || (directory ? packageManager(projectParentPath(directory)) : 'npm')
      }
    )
    packageManagers.set(directory, result)
    return result
  }

  return { readPackage, packageManager }
}
