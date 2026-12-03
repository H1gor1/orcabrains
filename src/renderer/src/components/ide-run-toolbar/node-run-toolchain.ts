import { validRange } from 'semver'
import { joinPath } from '@/lib/path'
import { translate } from '@/i18n/i18n'
import {
  readPackageManifest,
  workspaceRelativeDirectory
} from '@/components/right-sidebar/services/project-manifests'
import {
  serviceWorkspaceFileContext,
  type ServiceWorkspace
} from '@/components/right-sidebar/services/service-workspace'
import {
  isMissingRuntimePathError,
  statRuntimePath
} from '@/runtime/files/metadata/runtime-file-metadata-client'
import { readRuntimeFileContent } from '@/runtime/files/reads/runtime-file-read-client'

import {
  NODE_LTS_ALIAS,
  type NodeRunInterpreter,
  type NodeRunToolchain
} from '../../../../shared/node-runtime/node-run-toolchain-command'

export {
  buildNodeRunToolchainCommand,
  type NodeRunInterpreter,
  type NodeRunToolchain
} from '../../../../shared/node-runtime/node-run-toolchain-command'

const metadataLimit = 256 * 1024

function versionRequirement(version: string, source: string): NodeRunToolchain | null {
  const normalized = version.trim()
  if (!normalized || normalized === '*') {
    return null
  }
  if (normalized.length <= 128 && (NODE_LTS_ALIAS.test(normalized) || validRange(normalized))) {
    return { version: normalized, source }
  }
  throw new Error(
    translate(
      'ide.services.invalidNodeVersion',
      'Invalid Node.js version “{{version}}” in {{source}}.',
      {
        version: normalized,
        source
      }
    )
  )
}

async function readVersionFile(workspace: ServiceWorkspace, relativePath: string): Promise<string> {
  const context = serviceWorkspaceFileContext(workspace)
  const filePath = joinPath(workspace.path, relativePath)
  try {
    const stat = await statRuntimePath(context, filePath, undefined, { wakeWslDistro: true })
    if (stat.isDirectory || stat.size > metadataLimit) {
      return ''
    }
    const content = await readRuntimeFileContent({
      target: context.target,
      connectionId: context.connectionId,
      worktreeId: workspace.worktreeId,
      filePath,
      relativePath,
      wakeWslDistro: true
    })
    return content.isBinary ? '' : content.content
  } catch (error) {
    if (isMissingRuntimePathError(error)) {
      return ''
    }
    throw error
  }
}

function versionFileValue(text: string): string {
  return (
    text
      .split(/\r?\n/)
      .map((line) => line.split('#', 1)[0].trim())
      .find(Boolean) ?? ''
  )
}

function versionDirectories(directories: readonly string[]): Set<string> {
  const candidates = new Set<string>()
  for (const directory of directories) {
    const normalized = workspaceRelativeDirectory(directory)
    const segments = normalized?.split('/').filter(Boolean) ?? []
    while (segments.length > 0) {
      candidates.add(segments.join('/'))
      segments.pop()
    }
  }
  candidates.add('')
  return candidates
}

export async function resolveNodeRunToolchain(
  workspace: ServiceWorkspace,
  directories: readonly string[],
  interpreter?: NodeRunInterpreter
): Promise<NodeRunToolchain | null> {
  const executable = interpreter?.executable.trim()
  if (interpreter && executable && !['node', 'project'].includes(executable)) {
    if (
      !interpreter.homeRelative &&
      (NODE_LTS_ALIAS.test(executable) || (!/[\\/]/.test(executable) && validRange(executable)))
    ) {
      return versionRequirement(executable, 'IntelliJ')
    }
    return { interpreter: { ...interpreter, executable } }
  }

  for (const directory of versionDirectories(directories)) {
    const paths = ['.nvmrc', '.node-version', 'package.json'].map((name) =>
      joinPath(directory, name)
    )
    const [nvm, node, manifestText] = await Promise.all(
      paths.map((path) => readVersionFile(workspace, path))
    )
    const manifest = readPackageManifest(manifestText)
    const requirement =
      versionRequirement(versionFileValue(nvm), paths[0]) ??
      versionRequirement(versionFileValue(node), paths[1]) ??
      versionRequirement(manifest?.voltaNode ?? '', paths[2]) ??
      versionRequirement(manifest?.engineNode ?? '', paths[2])
    if (requirement) {
      return requirement
    }
  }
  return null
}
