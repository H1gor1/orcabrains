import { readGradleSettings } from './gradle-project-settings'
import {
  createWorkspaceGlobDiscovery,
  literalWorkspaceDirectories,
  readWorkspacePatterns
} from './javascript-project-workspaces'
import {
  createProjectDiscoveryFiles,
  projectChildPath,
  projectParentPath
} from './project-discovery-files'
import {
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

type Declaration = {
  directory: string
  kind: ProjectModule['kind']
  required: boolean
  gradleProjectName?: string
}

const INDEPENDENT_DIRECTORY_LIMIT = 96
const INDEPENDENT_DEPTH_LIMIT = 5
const DECLARATION_LIMIT = 512
const DISCOVERY_BATCH = 8
const GRADLE_SETTINGS = ['settings.gradle.kts', 'settings.gradle']
const GRADLE_BUILD = ['build.gradle.kts', 'build.gradle']
const PACKAGE_MANAGERS = new Set(['npm', 'pnpm', 'yarn', 'bun'])

function moduleName(directory: string): string {
  return directory.split('/').at(-1) || '.'
}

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

function declaredDirectory(value: string, parent: string): string | null {
  return value.includes('${') || /[*?]/.test(value)
    ? null
    : workspaceRelativeDirectory(value, parent)
}

function moduleKey(kind: ProjectModule['kind'], directory: string): string {
  return `${kind}:${directory}`
}

export async function discoverProjectModules(
  readFiles: Parameters<typeof createProjectDiscoveryFiles>[0],
  signal?: AbortSignal
): Promise<{ modules: ProjectModule[]; incomplete: boolean }> {
  const files = createProjectDiscoveryFiles(readFiles, signal)
  const modules = new Map<string, ProjectModule>()
  const inspections = new Set<string>()
  const seenDeclarations = new Set<string>()
  const gradleNames = new Set<string>()
  const declarations: Declaration[] = []
  const globOwners: { directory: string; patterns: ReturnType<typeof readWorkspacePatterns> }[] = []
  const expandGlobs = createWorkspaceGlobDiscovery(files)

  function enqueue(declaration: Declaration): void {
    const key = JSON.stringify([
      declaration.kind,
      declaration.directory,
      declaration.required,
      declaration.gradleProjectName
    ])
    if (seenDeclarations.has(key)) {
      return
    }
    if (seenDeclarations.size >= DECLARATION_LIMIT) {
      files.markIncomplete()
      return
    }
    seenDeclarations.add(key)
    declarations.push(declaration)
  }

  function enqueueDeclared(
    kind: Declaration['kind'],
    value: string,
    parent: string,
    gradleProjectName?: string
  ): void {
    const directory = declaredDirectory(value, parent)
    if (directory === null || directory === parent) {
      files.markIncomplete()
      return
    }
    enqueue({ kind, directory, required: true, gradleProjectName })
  }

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

  function add(
    directory: string,
    kind: ProjectModule['kind'],
    name = '',
    commands: ProjectModule['commands'] = []
  ): void {
    modules.set(moduleKey(kind, directory), {
      kind,
      directory,
      name: name || moduleName(directory),
      commands
    })
  }

  async function readProjects(directory: string) {
    const entries = await files.list(directory)
    if (!entries) {
      return null
    }
    const names = entries.files
    const settingsFile = GRADLE_SETTINGS.find((file) => names.has(file))
    const [pomText, settingsText, pkg, pnpmText] = await Promise.all([
      names.has('pom.xml') ? files.manifest(directory, 'pom.xml') : null,
      settingsFile ? files.manifest(directory, settingsFile) : null,
      names.has('package.json') ? readPackage(directory) : null,
      names.has('pnpm-workspace.yaml') ? files.manifest(directory, 'pnpm-workspace.yaml') : null
    ])
    const pom = pomText === null ? null : readMavenManifest(pomText)
    const settings = settingsText === null ? null : readGradleSettings(settingsText)
    const pnpm = pnpmText === null ? null : readPnpmWorkspaces(pnpmText)
    const manager = pkg ? await packageManager(directory) : ''
    return { names, pom, settings, settingsFile, pkg, pnpm, manager }
  }

  function discoverProjects(
    directory: string,
    project: NonNullable<Awaited<ReturnType<typeof readProjects>>>
  ): void {
    const { names, pom, settings, settingsFile, pkg, pnpm, manager } = project
    if (names.has('pom.xml')) {
      add(directory, 'Maven', pom?.name)
      if (!pom || pom.incomplete) {
        files.markIncomplete()
      }
      for (const module of pom?.modules ?? []) {
        enqueueDeclared('Maven', module.replace(/[\\/]pom\.xml$/, ''), directory)
      }
    }
    if (settingsFile || GRADLE_BUILD.some((file) => names.has(file))) {
      add(directory, 'Gradle', settings?.name)
      if (settings?.name) {
        gradleNames.add(directory)
      }
      if (settingsFile && (!settings || settings.incomplete)) {
        files.markIncomplete()
      }
      for (const child of settings?.projects ?? []) {
        enqueueDeclared(
          'Gradle',
          child.directory,
          directory,
          child.includedBuild ? undefined : child.name
        )
      }
    }
    if (pkg) {
      const commands = pkg.scripts
        .filter((name) => /^[a-z0-9_][a-z0-9_:.-]*$/i.test(name))
        .map((name) => ({ name, command: `${manager} run ${name}` }))
      add(directory, 'JavaScript', pkg.name, commands)
    }
    if ((names.has('package.json') && !pkg) || pkg?.incomplete || pnpm?.incomplete) {
      files.markIncomplete()
    }
    const patterns = readWorkspacePatterns(
      pnpm?.values ?? pkg?.workspaces ?? [],
      files.markIncomplete
    )
    for (const path of literalWorkspaceDirectories(directory, patterns)) {
      enqueue({ kind: 'JavaScript', directory: path, required: true })
    }
    if (patterns.some((pattern) => pattern.glob && !pattern.exclude)) {
      globOwners.push({ directory, patterns })
    }
  }

  async function inspect(directories: string[]): Promise<void> {
    const newDirectories = directories.filter((directory) => {
      if (inspections.has(directory)) {
        return false
      }
      inspections.add(directory)
      return true
    })
    const projects = await Promise.all(newDirectories.map(readProjects))
    for (const [index, project] of projects.entries()) {
      if (project) {
        discoverProjects(newDirectories[index], project)
      }
    }
  }

  async function applyDeclarations(): Promise<void> {
    while (declarations.length || globOwners.length) {
      signal?.throwIfAborted()
      if (!declarations.length) {
        const owner = globOwners.shift()
        if (owner) {
          const matches = [...(await expandGlobs(owner.directory, owner.patterns))]
          const listings = await Promise.all(matches.map(files.list))
          for (const [index, directory] of matches.entries()) {
            if (listings[index]?.files.has('package.json')) {
              enqueue({ kind: 'JavaScript', directory, required: false })
            }
          }
        }
        continue
      }

      const batch = declarations.splice(0, DISCOVERY_BATCH)
      const directories = batch.map(({ directory }) => directory)
      await inspect(directories)
      const listings = await Promise.all(directories.map(files.list))
      for (const [index, { kind, directory, required, gradleProjectName }] of batch.entries()) {
        const listing = listings[index]
        if (gradleProjectName && listing) {
          if (!gradleNames.has(directory)) {
            add(directory, 'Gradle', gradleProjectName)
            gradleNames.add(directory)
          }
        } else if (
          kind === 'Gradle' &&
          ![...GRADLE_SETTINGS, ...GRADLE_BUILD].some((file) => listing?.files.has(file))
        ) {
          files.markIncomplete()
        } else if (required && !modules.has(moduleKey(kind, directory))) {
          files.markIncomplete()
        }
      }
    }
  }

  const scan = [{ directory: '', depth: 0 }]
  let cursor = 0
  while (cursor < scan.length) {
    signal?.throwIfAborted()
    const batch = scan.slice(cursor, cursor + DISCOVERY_BATCH)
    await inspect(batch.map(({ directory }) => directory))
    await applyDeclarations()
    const listings = await Promise.all(batch.map(({ directory }) => files.list(directory)))
    for (const [index, { directory, depth }] of batch.entries()) {
      for (const child of listings[index]?.children ?? []) {
        if (scan.length >= INDEPENDENT_DIRECTORY_LIMIT || depth >= INDEPENDENT_DEPTH_LIMIT) {
          files.markIncomplete()
          break
        }
        scan.push({ directory: projectChildPath(directory, child), depth: depth + 1 })
      }
    }
    cursor += batch.length
  }
  const ordered = [...modules.values()].sort(
    (left, right) =>
      left.directory.localeCompare(right.directory, 'en') ||
      left.kind.localeCompare(right.kind, 'en')
  )
  return { modules: ordered, incomplete: files.incomplete }
}
