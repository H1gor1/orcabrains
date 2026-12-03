import { joinPath } from '@/lib/path'
import { translate } from '@/i18n/i18n'
import { writeRuntimeFile } from '@/runtime/files/mutations/runtime-file-mutation-client'
import type { ServiceWorkspace } from '@/components/right-sidebar/services/service-workspace'
import { serviceWorkspaceFileContext } from '@/components/right-sidebar/services/service-workspace'
import { workspaceRelativeDirectory } from '@/components/right-sidebar/services/project-manifests'
import { getDiskBaselineSignature } from '../../../../shared/file-write/disk-baseline-signature'
import type { FileWriteDiskPrecondition } from '../../../../shared/file-write/file-write-disk-precondition'
import { readWorkspaceRunFile } from './intellij-run-configuration-discovery'

const MAX_RUN_FILE_BYTES = 256 * 1024
const PERSONAL_FILE = '.idea/workspace.xml'

export type WorkspaceRunConfigurationFile = {
  content: string
  expectedSignature: string
}

function validateRelativePath(relativePath: string): void {
  const normalized = workspaceRelativeDirectory(relativePath)
  const allowed =
    relativePath.endsWith('.run.xml') ||
    (relativePath.startsWith('.idea/runConfigurations/') && relativePath.endsWith('.xml')) ||
    relativePath === PERSONAL_FILE
  if (!normalized || normalized !== relativePath || !allowed) {
    throw new Error('Invalid run configuration file path.')
  }
}

export async function readWorkspaceRunConfigurationFile(
  workspace: ServiceWorkspace,
  relativePath: string
): Promise<WorkspaceRunConfigurationFile> {
  validateRelativePath(relativePath)
  const content = await readWorkspaceRunFile(workspace, relativePath)
  if (new TextEncoder().encode(content).byteLength > MAX_RUN_FILE_BYTES) {
    throw new Error('The project file is not a supported text file.')
  }
  return { content, expectedSignature: getDiskBaselineSignature(content) }
}

export async function writeWorkspaceRunConfigurationFile(args: {
  workspace: ServiceWorkspace
  relativePath: string
  content: string
  expectedSignature: string
  assertCurrent: () => void
}): Promise<void> {
  validateRelativePath(args.relativePath)
  if (args.relativePath === PERSONAL_FILE) {
    throw new Error('The personal run configuration file is read-only.')
  }
  if (new TextEncoder().encode(args.content).byteLength > MAX_RUN_FILE_BYTES) {
    throw new Error('The project file is not a supported text file.')
  }
  const context = serviceWorkspaceFileContext(args.workspace)
  const precondition: FileWriteDiskPrecondition = {
    expectedSignature: args.expectedSignature,
    requireLosslessUtf8: true
  }
  const result = await writeRuntimeFile(
    context,
    joinPath(args.workspace.path, args.relativePath),
    args.content,
    undefined,
    precondition,
    args.assertCurrent
  )
  if (!result.ok) {
    throw new Error(
      result.diskConflict === 'not-utf8'
        ? translate(
            'ide.runEditor.invalidEncoding',
            'The XML file must use UTF-8 to save changes here.'
          )
        : translate(
            'ide.runEditor.fileChanged',
            'The XML file changed on disk. Reload it before applying changes.'
          )
    )
  }
}
