import type { DirEntry } from '../../../../../shared/file-listing/directory-entry'
import {
  readGradleSettings,
  readMavenManifest,
  readPackageManifest,
  readPnpmWorkspaces,
  workspaceRelativeDirectory
} from './project-manifests'

export type ProjectModule = {
  kind: 'JavaScript' | 'Maven' | 'Gradle'
  name: string
  directory: string
  commands: { name: string; command: string }[]
}

type DiscoveryFiles = {
  directory: (path: string) => Promise<DirEntry[]>
  manifest: (path: string) => Promise<string>
}

const DIRECTORY_LIMIT = 250
const MANIFEST_LIMIT = 256 * 1024
const GRADLE_SETTINGS = ['settings.gradle.kts', 'settings.gradle']
const GRADLE_BUILD = ['build.gradle.kts', 'build.gradle']
const SKIP_DIRS = new Set(['.git', 'node_modules', '.gradle'])

function childPath(parent: string, child: string): string {
  return parent ? `${parent}/${child}` : child
}

function moduleName(directory: string): string {
  return directory.split('/').at(-1) || '.'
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

function packageManager(declared: string, root: Set<string>): string {
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(declared)) {
    return declared
  }
  if (root.has('pnpm-workspace.yaml') || root.has('pnpm-lock.yaml')) {
    return 'pnpm'
  }
  if (root.has('yarn.lock')) {
    return 'yarn'
  }
  return root.has('bun.lock') || root.has('bun.lockb') ? 'bun' : 'npm'
}

export async function discoverProjectModules(
  files: DiscoveryFiles,
  signal?: AbortSignal
): Promise<{ modules: ProjectModule[]; incomplete: boolean }> {
  const modules: ProjectModule[] = []
  const listings = new Map<string, Promise<DirEntry[]>>()
  let incomplete = false

  async function directoryExists(path: string): Promise<boolean> {
    if (!path) {
      return true
    }
    const separator = path.lastIndexOf('/')
    const parent = await list(path.slice(0, Math.max(0, separator)))
    const name = path.slice(separator + 1)
    return parent.some((entry) => entry.name === name && entry.isDirectory && !entry.isSymlink)
  }

  function list(path: string): Promise<DirEntry[]> {
    signal?.throwIfAborted()
    const cached = listings.get(path)
    if (cached) {
      return cached
    }
    if (listings.size >= DIRECTORY_LIMIT || path.split('/').length > 30) {
      incomplete = true
      return Promise.resolve([])
    }
    const result = (async () => {
      if (!(await directoryExists(path))) {
        return []
      }
      signal?.throwIfAborted()
      return files.directory(path).catch((error: unknown) => {
        if (!path) {
          throw error
        }
        incomplete = true
        return []
      })
    })()
    listings.set(path, result)
    return result
  }

  async function names(directory: string): Promise<Set<string>> {
    return new Set(
      (await list(directory))
        .filter((entry) => !entry.isDirectory && !entry.isSymlink)
        .map((entry) => entry.name)
    )
  }

  async function manifest(path: string): Promise<string> {
    signal?.throwIfAborted()
    try {
      const content = await files.manifest(path)
      if (content.length <= MANIFEST_LIMIT) {
        return content
      }
    } catch {
      signal?.throwIfAborted()
    }
    incomplete = true
    return ''
  }

  const mavenVisited = new Set<string>()
  async function maven(directory: string): Promise<void> {
    if (mavenVisited.has(directory) || !(await names(directory)).has('pom.xml')) {
      return
    }
    mavenVisited.add(directory)
    const pom = readMavenManifest(await manifest(childPath(directory, 'pom.xml')))
    incomplete ||= !pom
    modules.push({
      kind: 'Maven',
      name: pom?.name || moduleName(directory),
      directory,
      commands: []
    })
    for (const module of pom?.modules ?? []) {
      const subproject = workspaceRelativeDirectory(module.replace(/\/pom\.xml$/, ''), directory)
      if (subproject !== null) {
        await maven(subproject)
      }
    }
  }

  const gradleVisited = new Set<string>()
  async function gradle(directory: string, projectName = '', declared = false): Promise<void> {
    if (gradleVisited.has(directory)) {
      return
    }
    gradleVisited.add(directory)
    const entries = await list(directory)
    const filesHere = new Set(
      entries.filter((entry) => !entry.isDirectory && !entry.isSymlink).map((entry) => entry.name)
    )
    const settingsFile = GRADLE_SETTINGS.find((file) => filesHere.has(file))
    if (
      !settingsFile &&
      !GRADLE_BUILD.some((file) => filesHere.has(file)) &&
      !(declared && (await directoryExists(directory)))
    ) {
      return
    }
    const settings = settingsFile
      ? readGradleSettings(await manifest(childPath(directory, settingsFile)))
      : null
    modules.push({
      kind: 'Gradle',
      name: settings?.name || projectName || moduleName(directory),
      directory,
      commands: []
    })
    for (const project of settings?.projects ?? []) {
      const subproject = workspaceRelativeDirectory(project.directory, directory)
      if (subproject !== null) {
        await gradle(subproject, project.name, !project.includedBuild)
      }
    }
  }

  async function expandPattern(pattern: string): Promise<Set<string>> {
    const matches = new Set<string>()
    const visited = new Set<string>()
    const normalized = workspaceRelativeDirectory(pattern)
    if (normalized === null || pattern.length > 256 || /[[\]{}]/.test(pattern)) {
      incomplete = true
      return matches
    }
    const segments = normalized.split('/').filter(Boolean)
    async function walk(directory: string, position: number): Promise<void> {
      if (position === segments.length) {
        matches.add(directory)
        return
      }
      const state = `${position}:${directory}`
      if (visited.has(state)) {
        return
      }
      visited.add(state)
      const segment = segments[position]
      if (segment === '**') {
        await walk(directory, position + 1)
      }
      for (const entry of await list(directory)) {
        if (
          entry.isDirectory &&
          !entry.isSymlink &&
          !SKIP_DIRS.has(entry.name) &&
          workspaceRelativeDirectory(entry.name) === entry.name &&
          (segment === '**' || matchesWorkspaceSegment(segment, entry.name))
        ) {
          await walk(childPath(directory, entry.name), segment === '**' ? position : position + 1)
        }
      }
    }
    await walk('', 0)
    return matches
  }

  async function javascript(rootNames: Set<string>): Promise<void> {
    const pkg = rootNames.has('package.json')
      ? readPackageManifest(await manifest('package.json'))
      : null
    const manager = packageManager(pkg?.packageManager ?? '', rootNames)
    function add(directory: string, data: NonNullable<typeof pkg>): void {
      modules.push({
        kind: 'JavaScript',
        name: data.name || moduleName(directory),
        directory,
        commands: data.scripts
          .filter((name) => /^[a-z0-9_][a-z0-9_:.-]*$/i.test(name))
          .map((name) => ({ name, command: `${manager} run ${name}` }))
      })
    }
    if (pkg) {
      add('', pkg)
    }
    const patterns = rootNames.has('pnpm-workspace.yaml')
      ? readPnpmWorkspaces(await manifest('pnpm-workspace.yaml'))
      : (pkg?.workspaces ?? [])
    const directories = new Set<string>()
    for (const pattern of patterns) {
      const exclude = pattern.startsWith('!')
      for (const directory of await expandPattern(exclude ? pattern.slice(1) : pattern)) {
        if (directory) {
          if (exclude) {
            directories.delete(directory)
          } else {
            directories.add(directory)
          }
        }
      }
    }
    for (const directory of directories) {
      if ((await names(directory)).has('package.json')) {
        const child = readPackageManifest(await manifest(childPath(directory, 'package.json')))
        if (child) {
          add(directory, child)
        }
      }
    }
  }

  const root = await names('')
  await Promise.all([maven(''), gradle(''), javascript(root)])
  modules.sort(
    (left, right) =>
      left.directory.localeCompare(right.directory) || left.kind.localeCompare(right.kind)
  )
  return { modules, incomplete }
}
