import type { editor } from 'monaco-editor'
import { useAppStore } from '@/store/index'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { acquireEditorFileOperation } from '@/lib/editor/file-operations/editor-file-operation-owner'
import { documentResourceAccess } from '@/lib/files/access/local-file-access'
import { readRuntimeFilePreview } from '@/runtime/files/reads/runtime-file-read-client'
import { statRuntimeReadTarget } from '@/runtime/files/reads/runtime-file-range-client'
import { runtimePathsExist } from '@/runtime/files/metadata/runtime-path-existence-batch'
import { isJavaDefinitionPath } from '../../../../../../shared/editor-language/java-definition-contract'
import {
  isCaseInsensitiveRuntimeRoot,
  isWindowsAbsolutePathLike,
  normalizeRuntimePathForComparison,
  relativePathInsideRoot,
  resolveRuntimePath
} from '../../../../../../shared/file-access/cross-platform-path'
import { getEditorModelOwnerKey } from '../../model-lifetime/identity/editor-model-owner'
import { toEditorModelUri } from '../../model-lifetime/identity/editor-model-uri'
import {
  definitionRelativePath,
  DEFINITION_PROJECT_ROOT,
  MAX_DEFINITION_FILE_LENGTH
} from './typescript-definition-protocol'

type FileOperation = ReturnType<typeof acquireEditorFileOperation>
type DefinitionProject = NonNullable<ReturnType<typeof acquireDefinitionProject>>
type DefinitionFile = NonNullable<ReturnType<typeof resolveDefinitionFile>>
const READ_CONCURRENCY = 8

function projectDefinitionRelativePath(fileName: string): string | null {
  const prefix = `${DEFINITION_PROJECT_ROOT}/`
  const relative = fileName.startsWith(prefix) ? fileName.slice(prefix.length) : ''
  return isJavaDefinitionPath(relative) ? relative : definitionRelativePath(fileName)
}

export function acquireDefinitionProject(fileId: string, model: editor.ITextModel) {
  const state = useAppStore.getState()
  const file = state.openFiles.find((entry) => entry.id === fileId)
  if (
    !file ||
    file.mode !== 'edit' ||
    file.readOnly ||
    file.externalSshTargetId ||
    file.terminalArtifactGrantId ||
    toEditorModelUri(file.filePath, getEditorModelOwnerKey(file, state)) !== model.uri.toString()
  ) {
    return null
  }
  const operation = acquireEditorFileOperation(useAppStore.getState, file)
  const root = operation.context.worktreePath
  const relativePath = root && relativePathInsideRoot(root, file.filePath)
  const fileName = `${DEFINITION_PROJECT_ROOT}/${relativePath ?? ''}`
  if (!root || !relativePath || !projectDefinitionRelativePath(fileName)) {
    return null
  }
  return {
    fileName,
    relativePath,
    caseSensitive: !isCaseInsensitiveRuntimeRoot(root),
    operation,
    root
  }
}

export function resolveDefinitionFile(project: DefinitionProject, fileName: string) {
  const relativePath = projectDefinitionRelativePath(fileName)
  if (!relativePath) {
    return null
  }
  const windows = isWindowsAbsolutePathLike(project.root)
  const filePath = resolveRuntimePath(project.root, relativePath, windows ? 'windows' : 'posix')
  if (relativePathInsideRoot(project.root, filePath) !== relativePath) {
    return null
  }
  project.operation.assertCurrent()
  try {
    const operation = acquireEditorFileOperation(useAppStore.getState, project.operation.file, {
      filePath,
      worktreePath: project.root
    })
    return sharesDefinitionHost(project.operation, operation)
      ? { filePath, relativePath, operation }
      : null
  } catch {
    return null
  }
}

function sharesDefinitionHost(a: FileOperation, b: FileOperation): boolean {
  const left = a.provenance.generation
  const right = b.provenance.generation
  return (
    left.route.runtimeEnvironmentId === right.route.runtimeEnvironmentId &&
    a.context.expectedExecutionHostId === b.context.expectedExecutionHostId
  )
}

export function findOpenDefinitionFile(
  filePath: string,
  operation: FileOperation
): OpenFile | undefined {
  const expectedPath = normalizeRuntimePathForComparison(filePath)
  const state = useAppStore.getState()
  return state.openFiles.find((file) => {
    if (
      file.worktreeId !== operation.file.worktreeId ||
      file.mode !== 'edit' ||
      file.externalSshTargetId ||
      normalizeRuntimePathForComparison(file.filePath) !== expectedPath
    ) {
      return false
    }
    try {
      return sharesDefinitionHost(operation, acquireEditorFileOperation(useAppStore.getState, file))
    } catch {
      return false
    }
  })
}

export async function readDefinitionFiles(
  project: DefinitionProject,
  fileNames: string[],
  getModel: (file: OpenFile) => editor.ITextModel | null,
  isCurrent: () => boolean
): Promise<(string | null)[]> {
  const results = fileNames.map<string | null>(() => null)
  const pending: { target: DefinitionFile; index: number }[] = []
  for (const [index, fileName] of fileNames.entries()) {
    const target = resolveDefinitionFile(project, fileName)
    if (!target) {
      continue
    }
    const existing = findOpenDefinitionFile(target.filePath, target.operation)
    if (existing?.isDirty) {
      const text =
        getModel(existing)?.getValue() ?? useAppStore.getState().editorDrafts[existing.id]
      results[index] = text !== undefined && text.length <= MAX_DEFINITION_FILE_LENGTH ? text : null
    } else {
      pending.push({ target, index })
    }
  }
  if (!pending.length || !isCurrent()) {
    return results
  }
  const existence = await runtimePathsExist(
    project.operation.context,
    pending.map(({ target }) => target.filePath),
    project.operation.provenance.generation.runtimePairingRevision
  ).catch(() => undefined)
  const candidates = pending.filter((_, index) => {
    const row = existence?.[index]
    return !row || !('exists' in row) || row.exists
  })
  for (let index = 0; index < candidates.length && isCurrent(); index += READ_CONCURRENCY) {
    await Promise.all(
      candidates.slice(index, index + READ_CONCURRENCY).map(async (candidate) => {
        results[candidate.index] = await readDefinitionFile(project, candidate.target)
      })
    )
  }
  return results
}

async function readDefinitionFile(
  project: DefinitionProject,
  target: DefinitionFile
): Promise<string | null> {
  const { filePath, relativePath, operation } = target
  const generation = operation.provenance.generation
  const context = {
    ...operation.context,
    expectedExternalSshTargetId: operation.context.connectionId,
    expectedEnvironmentPairingRevision: generation.runtimePairingRevision
  }
  const access = documentResourceAccess(project.operation.file.filePath)
  try {
    operation.assertCurrent()
    const stat = await statRuntimeReadTarget({ ...context, filePath, relativePath, access })
    if (stat.isDirectory || stat.size > MAX_DEFINITION_FILE_LENGTH) {
      return null
    }
    operation.assertCurrent()
    const result = await readRuntimeFilePreview(context, filePath, access)
    operation.assertCurrent()
    return !result.isBinary && result.content.length <= MAX_DEFINITION_FILE_LENGTH
      ? result.content
      : null
  } catch {
    return null
  }
}
