import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { basename, join, relative, sep } from 'node:path'
import {
  discoverWorkspaceComposeFiles,
  groupDiscoveredComposeStacks,
  hasComposeServices,
  isComposeManifestName,
  sanitizeComposeProjectName
} from '../docker-services/compose-discovery'

import type { DockerProjectProfile } from './docker-profile-schema'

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
  primaryCheckout?: string,
  profile?: DockerProjectProfile
): Promise<IsolationManifest[]> {
  const aliases = new Map(
    Object.entries(profile?.manifests?.aliases ?? {}).flatMap(([name, alternatives]) =>
      alternatives.map((alternative) => [alternative, name] as const)
    )
  )
  const order = profile?.manifests?.order ?? []
  const candidates = await discoverWorkspaceComposeFiles(root, (name) => /\.ya?ml$/i.test(name))
  const discovered = (
    await Promise.all(
      candidates.map(async (candidate) => {
        const { dirPath, fileName, filePath } = candidate
        const knownName =
          isComposeManifestName(fileName) || aliases.has(fileName) || order.includes(fileName)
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
  for (const fileName of profile?.manifests?.sharedFromPrimary ?? []) {
    const workspaceFile = join(root, fileName)
    const target = await realpath(workspaceFile).catch(() => undefined)
    if (
      primaryCheckout &&
      target === join(primaryCheckout, fileName) &&
      !discovered.some(({ filePath }) => filePath === workspaceFile) &&
      (await hasComposeServices(target))
    ) {
      discovered.push({ filePath: workspaceFile, dirPath: root, relativePath: fileName, fileName })
    }
  }

  const groups = groupDiscoveredComposeStacks(root, discovered)
  const manifests = new Map<string, IsolationManifest>()
  for (const { configFiles, workingDir } of groups) {
    const [first] = configFiles
    const file = relative(root, first).split(sep).join('/')
    const key = aliases.get(file) ?? file
    if (!manifests.has(key) || key === file) {
      manifests.set(key, { file: key, files: configFiles, cwd: workingDir })
    }
  }
  return [...manifests.values()].sort((left, right) => {
    const leftIndex = order.indexOf(left.file)
    const rightIndex = order.indexOf(right.file)
    return (
      (leftIndex === -1 ? order.length : leftIndex) -
        (rightIndex === -1 ? order.length : rightIndex) || left.file.localeCompare(right.file)
    )
  })
}
