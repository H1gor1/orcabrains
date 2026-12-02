import type { CancellationToken, editor, IPosition } from 'monaco-editor'
import { MAX_JAVA_DEFINITION_SOURCE_LENGTH } from '../../../../../../shared/editor-language/java-definition-contract'
import type { acquireDefinitionProject } from './monaco-definition-files'
import { DEFINITION_PROJECT_ROOT, type ProjectDefinition } from './typescript-definition-protocol'

export async function requestJavaDefinitions(
  project: NonNullable<ReturnType<typeof acquireDefinitionProject>>,
  model: editor.ITextModel,
  position: IPosition,
  token: CancellationToken
): Promise<ProjectDefinition[]> {
  const api = window.api.javaDefinition
  const { context } = project.operation
  if (
    !api ||
    context.target.kind !== 'local' ||
    context.expectedExecutionHostId !== 'local' ||
    model.getValueLength() > MAX_JAVA_DEFINITION_SOURCE_LENGTH ||
    token.isCancellationRequested
  ) {
    return []
  }
  const definition = await api.resolve({
    worktreeId: context.worktreeId,
    relativePath: project.relativePath,
    text: model.getValue(),
    offset: model.getOffsetAt(position)
  })
  if (!definition || token.isCancellationRequested) {
    return []
  }
  const { relativePath, text, start, end } = definition
  const lines = text.slice(0, start).split(/\r\n|[\r\n]/)
  const startColumn = (lines.at(-1)?.length ?? 0) + 1
  return [
    {
      fileName: `${DEFINITION_PROJECT_ROOT}/${relativePath}`,
      text,
      range: {
        startLineNumber: lines.length,
        startColumn,
        endLineNumber: lines.length,
        endColumn: startColumn + end - start
      }
    }
  ]
}
