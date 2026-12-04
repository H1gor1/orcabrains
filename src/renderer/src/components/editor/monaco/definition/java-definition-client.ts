import type { CancellationToken, editor, IPosition } from 'monaco-editor'
import { MAX_JAVA_DEFINITION_SOURCE_LENGTH } from '../../../../../../shared/editor-language/java-definition-contract'
import type { acquireDefinitionProject } from './monaco-definition-files'
import { DEFINITION_PROJECT_ROOT, type ProjectDefinition } from './typescript-definition-protocol'

export function warmJavaDefinitions(project: ReturnType<typeof acquireDefinitionProject>): void {
  const context = project?.operation.context
  if (context?.target.kind === 'local' && context.expectedExecutionHostId === 'local') {
    void window.api.javaDefinition?.warmup(context.worktreeId).catch(() => {})
  }
}

export async function requestJavaDefinitions(
  project: NonNullable<ReturnType<typeof acquireDefinitionProject>>,
  model: editor.ITextModel,
  position: IPosition,
  token: CancellationToken,
  references = false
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
  const request = {
    worktreeId: context.worktreeId,
    relativePath: project.relativePath,
    text: model.getValue(),
    offset: model.getOffsetAt(position)
  }
  const definitions = references ? await api.references(request) : [await api.resolve(request)]
  if (token.isCancellationRequested) {
    return []
  }
  return definitions.flatMap((definition) => {
    if (!definition) {
      return []
    }
    const { relativePath, text, start, end, librarySource } = definition
    const lines = text.slice(0, start).split(/\r\n|[\r\n]/)
    const startColumn = (lines.at(-1)?.length ?? 0) + 1
    const endLines = text.slice(start, end).split(/\r\n|[\r\n]/)
    return [
      {
        fileName: `${librarySource ? '/java-library' : DEFINITION_PROJECT_ROOT}/${relativePath}`,
        librarySource,
        text,
        range: {
          startLineNumber: lines.length,
          startColumn,
          endLineNumber: lines.length + endLines.length - 1,
          endColumn: endLines.length === 1 ? startColumn + end - start : endLines.at(-1)!.length + 1
        }
      }
    ]
  })
}
