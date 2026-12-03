import { readFile, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { z } from 'zod'
import { isDescendantOrEqualExact } from '../../filesystem/local-file-io/filesystem-path-containment'

const FLAT_CONFIG_NAMES = [
  'eslint.config.js',
  'eslint.config.mjs',
  'eslint.config.cjs',
  'eslint.config.ts',
  'eslint.config.mts',
  'eslint.config.cts'
]
const LEGACY_CONFIG_NAMES = [
  '.eslintrc.js',
  '.eslintrc.cjs',
  '.eslintrc.yaml',
  '.eslintrc.yml',
  '.eslintrc.json',
  '.eslintrc'
]
const manifestSchema = z.lazy(() =>
  z.object({
    eslintConfig: z.unknown().optional(),
    version: z.string().optional(),
    bin: z.union([z.string(), z.object({ eslint: z.string().optional() })]).optional()
  })
)

type Config = { cwd: string; flatPath?: string }
type InstalledESLint = { entry: string; major: number }

export async function discoverProjectESLint(
  root: string,
  filePath: string
): Promise<(Config & InstalledESLint) | { reason: 'config' | 'installation' }> {
  const directories: string[] = []
  for (let current = dirname(filePath); ; current = dirname(current)) {
    if (!isDescendantOrEqualExact(current, root)) {
      return { reason: 'config' }
    }
    directories.push(current)
    if (current === root) {
      break
    }
  }
  const [config, installed] = await Promise.all([
    findConfig(directories),
    findInstallation(directories)
  ])
  if (!config) {
    return { reason: 'config' }
  }
  return installed ? { ...config, ...installed } : { reason: 'installation' }
}

async function isFile(path: string): Promise<boolean> {
  return (await stat(path).catch(() => null))?.isFile() ?? false
}

async function readManifest(path: string) {
  const info = await stat(path).catch(() => null)
  if (!info?.isFile() || info.size > 1024 * 1024) {
    return undefined
  }
  try {
    return manifestSchema.parse(JSON.parse(await readFile(path, 'utf8')))
  } catch {
    return undefined
  }
}

async function findConfig(directories: string[]): Promise<Config | undefined> {
  let legacyCwd: string | undefined
  for (const cwd of directories) {
    const names = [...FLAT_CONFIG_NAMES, ...LEGACY_CONFIG_NAMES]
    const paths = names.map((name) => join(cwd, name))
    const manifestPath = join(cwd, 'package.json')
    const [exists, manifest] = await Promise.all([
      Promise.all(paths.map(isFile)),
      readManifest(manifestPath)
    ])
    const flatIndex = exists.slice(0, FLAT_CONFIG_NAMES.length).indexOf(true)
    if (flatIndex !== -1) {
      return legacyCwd ? { cwd: legacyCwd } : { cwd, flatPath: paths[flatIndex] }
    }
    if (exists.slice(FLAT_CONFIG_NAMES.length).includes(true) || manifest?.eslintConfig) {
      // A nested legacy override can inherit the owning package's .eslintignore and cwd.
      legacyCwd = cwd
      if (manifest) {
        break
      }
    }
  }
  return legacyCwd ? { cwd: legacyCwd } : undefined
}

async function findInstallation(directories: string[]): Promise<InstalledESLint | undefined> {
  for (const cwd of directories) {
    const packageDir = join(cwd, 'node_modules', 'eslint')
    const manifest = await readManifest(join(packageDir, 'package.json'))
    const bin = typeof manifest?.bin === 'string' ? manifest.bin : manifest?.bin?.eslint
    const major = Number(manifest?.version?.split('.')[0])
    if (!bin || !Number.isInteger(major) || major <= 0 || isAbsolute(bin)) {
      continue
    }
    const entry = resolve(packageDir, bin)
    if (
      entry !== packageDir &&
      isDescendantOrEqualExact(entry, packageDir) &&
      (await isFile(entry))
    ) {
      return { entry, major }
    }
  }
  return undefined
}
