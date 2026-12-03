import { useEffect, useRef } from 'react'
import { diffArrays } from 'diff'
import type { editor } from 'monaco-editor'
import { splitBlameLines } from '../blame/blame-line-mapping'
import { translate } from '@/i18n/i18n'

export function useMonacoGitGutter(
  mountedEditor: editor.IStandaloneCodeEditor | null,
  baseline: string | undefined,
  content: string
): void {
  const decorationsRef = useRef<editor.IEditorDecorationsCollection | null>(null)
  useEffect(() => {
    if (!mountedEditor || baseline === undefined) {
      return
    }
    const decorations = mountedEditor.createDecorationsCollection()
    decorationsRef.current = decorations
    return () => {
      decorations.clear()
      decorationsRef.current = null
    }
  }, [mountedEditor, baseline])

  useEffect(() => {
    const decorations = decorationsRef.current
    if (!mountedEditor || baseline === undefined || !decorations) {
      return
    }
    const timer = setTimeout(() => {
      const changes =
        baseline === content
          ? []
          : diffArrays(splitBlameLines(baseline), splitBlameLines(content), { timeout: 35 })
      if (!changes) {
        decorations.clear()
        return
      }
      const result: editor.IModelDeltaDecoration[] = []
      const lastLine = mountedEditor.getModel()?.getLineCount() ?? 1
      let line = 1
      for (let index = 0; index < changes.length; index++) {
        const change = changes[index]
        if (!change.added && !change.removed) {
          line += change.count
          continue
        }
        if (change.removed && changes[index + 1]?.added) {
          const added = changes[++index]
          const modified = Math.min(change.count, added.count)
          result.push(gutterDecoration(line, line + modified - 1, 'modified'))
          if (added.count > modified) {
            result.push(gutterDecoration(line + modified, line + added.count - 1, 'added'))
          }
          line += added.count
          if (change.count > modified) {
            const anchor = Math.min(line, lastLine)
            result.push(gutterDecoration(anchor, anchor, 'deleted'))
          }
        } else if (change.added) {
          result.push(gutterDecoration(line, line + change.count - 1, 'added'))
          line += change.count
        } else {
          const anchor = Math.min(line, lastLine)
          result.push(gutterDecoration(anchor, anchor, 'deleted'))
        }
      }
      decorations.set(result)
    }, 200)
    return () => clearTimeout(timer)
  }, [mountedEditor, baseline, content])
}

function gutterDecoration(
  start: number,
  end: number,
  kind: 'added' | 'modified' | 'deleted'
): editor.IModelDeltaDecoration {
  const label =
    kind === 'added'
      ? translate('editor.gitGutter.added', 'Added lines')
      : kind === 'modified'
        ? translate('editor.gitGutter.modified', 'Modified lines')
        : translate('editor.gitGutter.deleted', 'Deleted lines')
  return {
    range: { startLineNumber: start, startColumn: 1, endLineNumber: end, endColumn: 1 },
    options: {
      isWholeLine: true,
      linesDecorationsClassName: `orca-git-gutter-${kind}`,
      linesDecorationsTooltip: label
    }
  }
}
