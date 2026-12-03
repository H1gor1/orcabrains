import { joinPath } from '@/lib/path'
import { readRuntimeDirectory } from '@/runtime/files/reads/runtime-directory-read'
import { readRuntimeFileContent } from '@/runtime/files/reads/runtime-file-read-client'
import { searchRuntimeFiles } from '@/runtime/files/search/runtime-file-search-client'
import { statRuntimePath } from '@/runtime/files/metadata/runtime-file-metadata-client'
import {
  discoverWorkspaceModules,
  serviceWorkspaceFileContext,
  type ServiceWorkspace
} from '@/components/right-sidebar/services/service-workspace'
import { workspaceRelativeDirectory } from '@/components/right-sidebar/services/project-manifests'
import { projectChildPath } from '@/components/right-sidebar/services/project-discovery-files'
import type { RunConfiguration } from '@/components/right-sidebar/services/run-configuration-storage'
import { PrioritySemaphore } from '../../../../shared/concurrency/priority-semaphore'
import { isWindowsAbsolutePathLike } from '../../../../shared/file-access/cross-platform-path'
import { isWslUncPath } from '../../../../shared/file-access/wsl-paths'
import { isIntelliJJvmType } from './intellij-jvm-run-configurations'
import { parseIntelliJRunConfigurationElements } from './intellij-run-configuration-xml'
import { convertIntelliJRunConfiguration } from './intellij-run-configurations'

const LEGACY_DIRECTORY = '.idea/runConfigurations'
const PERSONAL_FILE = '.idea/workspace.xml'
const MAX_RUN_FILE_BYTES = 256 * 1024
const ROOT_WRAPPERS = new Set(['mvnw', 'mvnw.cmd', 'gradlew', 'gradlew.bat'])

function isRunFile(path: string): boolean {
  return (
    path.endsWith('.run.xml') ||
    path === PERSONAL_FILE ||
    (path.startsWith(`${LEGACY_DIRECTORY}/`) && path.endsWith('.xml'))
  )
}

function precedence(path: string): number {
  if (/^\.run\/[^/]+\.run\.xml$/.test(path)) {
    return 0
  }
  if (path.endsWith('.run.xml')) {
    return 1
  }
  return path === PERSONAL_FILE ? 3 : 2
}

export async function readWorkspaceRunFile(
  workspace: ServiceWorkspace,
  relativePath: string
): Promise<string> {
  if (!relativePath || workspaceRelativeDirectory(relativePath) !== relativePath) {
    throw new Error('Invalid project file path.')
  }
  const context = serviceWorkspaceFileContext(workspace)
  const filePath = joinPath(workspace.path, relativePath)
  const info = await statRuntimePath(context, filePath)
  if (info.isDirectory || info.size > MAX_RUN_FILE_BYTES) {
    throw new Error('The project file is not a supported text file.')
  }
  const { content, isBinary } = await readRuntimeFileContent({ ...context, filePath, relativePath })
  if (isBinary || content.length > MAX_RUN_FILE_BYTES) {
    throw new Error('The project file is not a supported text file.')
  }
  return content
}

export async function discoverIntelliJRunConfigurations(
  workspace: ServiceWorkspace,
  signal: AbortSignal
): Promise<RunConfiguration[]> {
  const context = serviceWorkspaceFileContext(workspace)
  const readDir = (dir: string) =>
    readRuntimeDirectory(context, joinPath(workspace.path, dir), { followSymlinks: false }).catch(
      () => []
    )
  const [shared, root] = await Promise.all([
    searchRuntimeFiles(
      context,
      {
        rootPath: workspace.path,
        query: '<configuration',
        caseSensitive: true,
        includePattern: '*.run.xml'
      },
      signal
    ).catch(() => ({ files: [] })),
    readDir('')
  ])
  signal.throwIfAborted()
  const candidates = new Set(
    shared.files
      .map((file) => file.relativePath)
      .filter((path) => isRunFile(path) && workspaceRelativeDirectory(path) === path)
  )
  const isDirectory = (entries: typeof root, name: string): boolean =>
    entries.some((entry) => entry.name === name && entry.isDirectory && !entry.isSymlink)
  const collect = (entries: typeof root, dir: string): void => {
    for (const entry of entries) {
      const relativePath = projectChildPath(dir, entry.name)
      if (!entry.isDirectory && !entry.isSymlink && isRunFile(relativePath)) {
        candidates.add(relativePath)
      }
    }
  }
  collect(root, '')
  const [classic, idea] = await Promise.all([
    isDirectory(root, '.run') ? readDir('.run') : [],
    isDirectory(root, '.idea') ? readDir('.idea') : []
  ])
  collect(classic, '.run')
  collect(idea, '.idea')
  if (isDirectory(idea, 'runConfigurations')) {
    collect(await readDir(LEGACY_DIRECTORY), LEGACY_DIRECTORY)
  }

  const io = new PrioritySemaphore(8)
  const orderedPaths = [...candidates].sort(
    (a, b) => precedence(a) - precedence(b) || a.localeCompare(b)
  )
  const parsed = await Promise.all(
    orderedPaths.map(async (path) => {
      const release = await io.acquire(0, signal)
      try {
        const xml = await readWorkspaceRunFile(workspace, path)
        return {
          path,
          elements: parseIntelliJRunConfigurationElements(xml, path === PERSONAL_FILE)
        }
      } catch {
        return { path, elements: [] }
      } finally {
        release()
      }
    })
  )
  signal.throwIfAborted()
  const needsJvm = parsed.some(({ elements }) =>
    elements.some((element) => isIntelliJJvmType(element.getAttribute('type') ?? ''))
  )
  const { modules } = needsJvm
    ? await discoverWorkspaceModules(workspace, signal).catch(() => ({ modules: [] }))
    : { modules: [] }
  const wrappers = new Set(
    root
      .filter((entry) => !entry.isDirectory && !entry.isSymlink && ROOT_WRAPPERS.has(entry.name))
      .map((entry) => entry.name)
  )
  await Promise.all(
    [...new Set(modules.map((module) => module.directory).filter(Boolean))].map(
      async (directory) => {
        const release = await io.acquire(0, signal)
        try {
          for (const entry of await readDir(directory)) {
            if (!entry.isDirectory && !entry.isSymlink && ROOT_WRAPPERS.has(entry.name)) {
              wrappers.add(projectChildPath(directory, entry.name))
            }
          }
        } finally {
          release()
        }
      }
    )
  )
  signal.throwIfAborted()
  const isWindows = isWindowsAbsolutePathLike(workspace.path) && !isWslUncPath(workspace.path)
  const configurations = new Map<string, RunConfiguration>()
  for (const { path, elements } of parsed) {
    for (const element of elements) {
      const config = convertIntelliJRunConfiguration(element, path, {
        workspacePath: workspace.path,
        isWindows,
        modules,
        wrappers
      })
      if (config && !configurations.has(config.id)) {
        configurations.set(config.id, config)
      }
    }
  }
  return [...configurations.values()]
}
