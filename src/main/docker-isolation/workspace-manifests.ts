import { createHash } from 'node:crypto'
import { realpath, stat } from 'node:fs/promises'
import { basename, join, relative, sep } from 'node:path'
import {
  discoverWorkspaceComposeFiles,
  groupDiscoveredComposeStacks,
  hasComposeServices,
  isComposeManifestName,
  sanitizeComposeProjectName
} from '../docker-services/compose-discovery'

const halManifest = /^\.?docker-(?:database|dependencies|development|project)\.ya?ml$/i
const generatedDatabaseManifest = '.docker-database.yml'
const databaseManifest = /^\.?docker-database\.ya?ml$/i

export type IsolationManifest = {
  file: string
  files: string[]
  cwd: string
}

export function isolationWorkspaceProject(root: string, worktreeId: string): string {
  const hash = createHash('sha256')
    .update(JSON.stringify([root, worktreeId]))
    .digest('hex')
    .slice(0, 16)
  return `orca-${sanitizeComposeProjectName(basename(root)).slice(0, 28)}-${hash}`
}

export function isolationStackProject(workspaceProject: string, file: string): string {
  const hash = createHash('sha256').update(file).digest('hex').slice(0, 12)
  return `${workspaceProject}-${hash}`
}

export async function discoverIsolationManifests(
  root: string,
  primaryCheckout?: string
): Promise<IsolationManifest[]> {
  const candidates = await discoverWorkspaceComposeFiles(root, (name) => /\.ya?ml$/i.test(name))
  const discovered = (
    await Promise.all(
      candidates.map(async (candidate) => {
        const { dirPath, fileName, filePath } = candidate
        const knownName = isComposeManifestName(fileName) || halManifest.test(fileName)
        if (dirPath !== root && !knownName) {
          return null
        }
        // A named override can contain only volumes or other top-level sections.
        return (knownName && /\.override\.ya?ml$/i.test(fileName)) ||
          (await hasComposeServices(filePath))
          ? candidate
          : null
      })
    )
  ).filter((candidate) => candidate !== null)
  const primaryDatabase = primaryCheckout && join(primaryCheckout, generatedDatabaseManifest)
  const workspaceDatabase = join(root, generatedDatabaseManifest)
  if (primaryDatabase && !discovered.some(({ filePath }) => filePath === workspaceDatabase)) {
    // HAL checkouts can explicitly share the generated manifest through .worktree-include.
    const target = await realpath(workspaceDatabase).catch(() => undefined)
    if (target === primaryDatabase && (await stat(target).catch(() => undefined))?.isFile()) {
      discovered.push({
        filePath: workspaceDatabase,
        dirPath: root,
        relativePath: generatedDatabaseManifest,
        fileName: generatedDatabaseManifest
      })
    }
  }

  const groups = groupDiscoveredComposeStacks(root, discovered)
  const manifests = new Map<string, IsolationManifest>()
  for (const { configFiles, workingDir } of groups) {
    const [first] = configFiles
    const file = relative(root, first).split(sep).join('/')
    const database = databaseManifest.test(basename(first))
    const key = database ? file.replace(/\.?docker-database\.ya?ml$/i, 'docker-database.yml') : file
    if (!manifests.has(key) || (database && !basename(first).startsWith('.'))) {
      manifests.set(key, { file: key, files: configFiles, cwd: workingDir })
    }
  }
  return [...manifests.values()].sort((left, right) => left.file.localeCompare(right.file))
}
