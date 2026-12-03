import { access, constants, readdir, realpath, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import type { JavaToolchainRequest } from '../../shared/ide-debug/java-debug-contract'
import { resolveExecutableCommandAsync } from '../../shared/shell/command-resolution/node-cli-command-async-resolution'
import {
  openLocalRegularFile,
  readLocalFileBounded
} from '../filesystem/local-file-io/local-regular-file-read'
import { resolveJavaExecutable } from './java-executable'

async function readText(path: string, limit: number): Promise<string> {
  try {
    const { handle, stats } = await openLocalRegularFile(path)
    try {
      return (await readLocalFileBounded(handle, limit, stats.size)).toString('utf8')
    } finally {
      await handle.close()
    }
  } catch {
    return ''
  }
}

const installedVersionOrder = new Intl.Collator('en', { numeric: true })

async function directories(parent: string): Promise<string[]> {
  const entries = await readdir(parent, { withFileTypes: true }).catch(() => [])
  return entries
    .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
    .map((entry) => entry.name)
    .sort((a, b) => installedVersionOrder.compare(b, a))
    .slice(0, 100)
    .map((name) => join(parent, name))
}

function parseMajor(value: string): number | undefined {
  const match = value.match(/(?:^|[^\d.])(?:1\.)?(\d{1,2})(?=$|[.\s_+-])/)
  const major = Number(match?.[1])
  return major >= 5 ? major : undefined
}

function expandHome(path: string, home: string): string {
  return path.replace(/^(?:\$USER_HOME\$|~)(?=$|[\\/])/, () => home)
}

async function jdkHome(path: string | undefined): Promise<string | undefined> {
  if (!path || !isAbsolute(path)) {
    return undefined
  }
  for (const candidate of process.platform === 'darwin'
    ? [path, join(path, 'Contents', 'Home')]
    : [path]) {
    const java = await resolveJavaExecutable(candidate)
    if (java && (await stat(java).catch(() => null))?.isFile()) {
      return realpath(candidate).catch(() => candidate)
    }
  }
  return undefined
}

async function versionAt(home: string): Promise<number | undefined> {
  const release = await readText(join(home, 'release'), 64 * 1024)
  const version = /^JAVA_VERSION="([^"\r\n]+)"/m.exec(release)?.[1]
  return version ? parseMajor(version) : undefined
}

async function hasCompiler(home: string): Promise<boolean> {
  const file = join(home, 'bin', process.platform === 'win32' ? 'javac.exe' : 'javac')
  try {
    await access(file, constants.X_OK)
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}

function decodeAttribute(value: string): string {
  const entities: Record<string, string> = { amp: '&', apos: "'", gt: '>', lt: '<', quot: '"' }
  return value.replace(/&(?:([a-z]+)|#(\d+)|#x([\da-f]+));/gi, (encoded, name, decimal, hex) => {
    if (name) {
      return entities[name] ?? encoded
    }
    const point = decimal ? Number(decimal) : Number.parseInt(hex, 16)
    return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : encoded
  })
}

async function intellijSdkPaths(home: string, sdkName: string): Promise<string[]> {
  const env = process.env
  const configRoot =
    process.platform === 'darwin'
      ? join(home, 'Library', 'Application Support')
      : process.platform === 'win32'
        ? env.APPDATA || join(home, 'AppData', 'Roaming')
        : env.XDG_CONFIG_HOME || join(home, '.config')
  const configDirs = await directories(join(configRoot, 'JetBrains'))
  const paths = await Promise.all(
    configDirs
      .filter((dir) => /^(?:IntelliJIdea|IdeaIC)/.test(basename(dir)))
      .map(async (dir) => {
        const xml = (await readText(join(dir, 'options', 'jdk.table.xml'), 1024 * 1024)).replace(
          /<!--[\s\S]*?-->/g,
          ''
        )
        return Array.from(xml.matchAll(/<jdk\b[^>]*>([\s\S]*?)<\/jdk>/g)).flatMap(([, entry]) => {
          const field = (tag: string) => {
            const match = entry.match(
              new RegExp(`<${tag}\\b[^>]*?\\bvalue=(?:"([^"]*)"|'([^']*)')`)
            )
            return match ? decodeAttribute(match[1] ?? match[2]) : ''
          }
          const path = field('homePath')
          return field('type') === 'JavaSDK' && field('name') === sdkName && path
            ? [expandHome(path, home)]
            : []
        })
      })
  )
  return paths.flat()
}

async function installedPaths(home: string): Promise<string[]> {
  const env = process.env
  const sdkman = env.SDKMAN_DIR || join(home, '.sdkman')
  const userRoots = [
    join(home, '.jdks'),
    join(sdkman, 'candidates', 'java'),
    join(home, '.gradle', 'jdks'),
    join(home, '.asdf', 'installs', 'java'),
    join(home, '.local', 'share', 'mise', 'installs', 'java')
  ]
  const platformRoots =
    process.platform === 'darwin'
      ? [
          join(home, 'Library', 'Java', 'JavaVirtualMachines'),
          '/Library/Java/JavaVirtualMachines',
          '/opt/homebrew/opt',
          '/usr/local/opt'
        ]
      : process.platform === 'win32'
        ? [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA]
            .filter((path): path is string => !!path)
            .flatMap((path) =>
              ['Java', 'Eclipse Adoptium', 'Microsoft', 'Amazon Corretto', 'Zulu', 'BellSoft'].map(
                (vendor) => join(path, vendor)
              )
            )
        : ['/usr/lib/jvm', '/usr/java']
  const lists = await Promise.all([...userRoots, ...platformRoots].map(directories))
  return lists
    .flat()
    .flatMap((path) =>
      basename(path).startsWith('openjdk') &&
      process.platform === 'darwin' &&
      dirname(path).endsWith('/opt')
        ? [join(path, 'libexec', 'openjdk.jdk')]
        : [path]
    )
}

export async function resolveJavaRunHome(
  input: Omit<JavaToolchainRequest, 'worktreeId' | 'worktreePath'>
): Promise<string | undefined> {
  const home = homedir()
  const { javaHome, sdkName, explicitSdk, version, requireCompiler } = input
  const resolveHome = async (path: string | undefined) => {
    const resolved = await jdkHome(path)
    return resolved && (!requireCompiler || (await hasCompiler(resolved))) ? resolved : undefined
  }
  if (javaHome) {
    const configured = await resolveHome(expandHome(javaHome, home))
    if (!configured) {
      throw new Error(
        requireCompiler
          ? 'Enter the absolute path to an installed JDK containing java and javac.'
          : 'Enter the absolute path to an installed JDK containing a Java executable.'
      )
    }
    const configuredVersion = version && (await versionAt(configured))
    if (version && (!configuredVersion || configuredVersion < version)) {
      throw new Error(`The project requires Java ${version}. Select that JDK or a newer one.`)
    }
    return configured
  }

  const sdkPaths = sdkName ? await intellijSdkPaths(home, sdkName) : []
  for (const path of sdkPaths) {
    const configured = await resolveHome(path)
    if (!configured) {
      continue
    }
    if (!version || ((await versionAt(configured)) ?? 0) >= version) {
      return configured
    }
    if (explicitSdk) {
      throw new Error(
        `IntelliJ SDK “${sdkName}” does not meet the project's Java ${version} requirement.`
      )
    }
  }

  const sdkVersion = sdkName ? parseMajor(sdkName) : undefined
  const expected = Math.max(version ?? 0, sdkVersion ?? 0)
  if (sdkName && (!expected || (explicitSdk && !sdkVersion))) {
    throw new Error(
      `IntelliJ SDK “${sdkName}” is unavailable. Select an installed JDK in the run configuration.`
    )
  }
  if (version && explicitSdk && sdkVersion && sdkVersion < version) {
    throw new Error(
      `IntelliJ SDK “${sdkName}” does not meet the project's Java ${version} requirement.`
    )
  }
  const fromEnv = await resolveHome(process.env.JAVA_HOME)
  if (fromEnv && !expected) {
    return fromEnv
  }
  const fromPath = await resolveExecutableCommandAsync('java')
  const canonicalJava = fromPath && (await realpath(fromPath).catch(() => null))
  const pathHome = canonicalJava ? await resolveHome(dirname(dirname(canonicalJava))) : undefined
  if (!expected) {
    return pathHome
  }
  for (const path of [fromEnv, pathHome]) {
    if (path && (await versionAt(path)) === expected) {
      return path
    }
  }

  const installed = new Set(
    (await Promise.all((await installedPaths(home)).map(resolveHome))).filter(
      (path): path is string => !!path
    )
  )
  const homes = [...new Set([fromEnv, pathHome, ...installed])].filter(
    (path): path is string => !!path
  )
  const versions = await Promise.all(
    homes.map(async (path) => ({ path, major: (await versionAt(path)) ?? 0 }))
  )
  const exact = versions.find(({ major }) => major === expected)
  const compatible = explicitSdk
    ? undefined
    : versions.filter(({ major }) => major > expected).sort((a, b) => a.major - b.major)[0]
  const selected = exact ?? compatible
  if (!selected) {
    if (explicitSdk) {
      throw new Error(
        `Java ${expected} is unavailable. Install that JDK or select a different SDK.`
      )
    }
    throw new Error(
      `Java ${expected} is required. Install that JDK or a newer one and set its path in the run configuration.`
    )
  }
  return selected.path
}

export async function resolveJavaDebuggerExecutable(target: string): Promise<string> {
  const minimum = 16
  const path = await realpath(target).catch(() => target)
  const home = dirname(dirname(path))
  if (((await versionAt(home)) ?? 0) >= minimum && (await hasCompiler(home))) {
    return target
  }
  const debuggerHome = await resolveJavaRunHome({ version: minimum, requireCompiler: true }).catch(
    () => undefined
  )
  const debuggerJava = debuggerHome && (await resolveJavaExecutable(debuggerHome))
  if (!debuggerJava) {
    throw new Error('Install JDK 17 or newer to start the Orca Java debugger.')
  }
  return debuggerJava
}
