import { useEffect, useState } from 'react'
import type { editor } from 'monaco-editor'
import { useTranslate } from '@/i18n/use-translate'
import {
  getGitGutterHunks,
  getGitGutterRollback,
  type GitGutterHunk
} from './monaco-git-gutter-hunks'

type GitGutterChange = {
  hunk: GitGutterHunk
  x: number
  y: number
  rollback: () => void
}

const gutterMarker = 'orca-git-gutter-marker'

export function useMonacoGitGutter(
  mountedEditor: editor.IStandaloneCodeEditor | null,
  baseline: string | undefined,
  editable: boolean
): { change: GitGutterChange | null; close: () => void } {
  const t = useTranslate()
  const label = t('editor.gitGutter.showChange', 'Show change')
  const added = t('editor.gitGutter.added', 'Added lines')
  const modified = t('editor.gitGutter.modified', 'Modified lines')
  const deleted = t('editor.gitGutter.deleted', 'Deleted lines')
  const [change, setChange] = useState<GitGutterChange | null>(null)

  useEffect(() => {
    if (!mountedEditor || baseline === undefined) {
      return
    }
    const decorations = mountedEditor.createDecorationsCollection()
    let lines: string[] = []
    const markers = new Map<number, GitGutterHunk>()
    let renderedModel: editor.ITextModel | null = null
    let renderedVersion: number | undefined
    const render = (): void => {
      const model = mountedEditor.getModel()
      renderedModel = model
      renderedVersion = model?.getVersionId()
      lines = model?.getLinesContent() ?? []
      const result: editor.IModelDeltaDecoration[] = []
      for (const hunk of getGitGutterHunks(baseline, lines)) {
        const modifiedCount = Math.min(hunk.before.length, hunk.after.length)
        for (let offset = 0; offset < hunk.after.length; offset++) {
          const line = hunk.start + offset
          markers.set(line, hunk)
        }
        if (modifiedCount) {
          result.push(
            gutterDecoration(hunk.start, hunk.start + modifiedCount - 1, 'modified', modified)
          )
        }
        if (hunk.after.length > modifiedCount) {
          result.push(
            gutterDecoration(
              hunk.start + modifiedCount,
              hunk.start + hunk.after.length - 1,
              'added',
              added
            )
          )
        }
        if (hunk.before.length > modifiedCount) {
          const anchor = Math.min(hunk.start + hunk.after.length, lines.length)
          markers.set(anchor, hunk)
          result.push(gutterDecoration(anchor, anchor, 'deleted', deleted))
        }
      }
      decorations.set(result)
    }
    const show = (line: number, x: number, y: number): void => {
      const model = mountedEditor.getModel()
      const hunk = markers.get(line)
      if (!hunk || !model || model !== renderedModel || model.getVersionId() !== renderedVersion) {
        return
      }
      const version = renderedVersion
      const rollback = (): void => {
        if (mountedEditor.getModel() !== model || model.getVersionId() !== version) {
          return
        }
        const edit = getGitGutterRollback(hunk, lines, model.getEOL())
        mountedEditor.pushUndoStop()
        mountedEditor.executeEdits('orca.gitGutter.rollback', [edit])
        mountedEditor.pushUndoStop()
      }
      setChange({ hunk, x, y, rollback })
    }
    const stopObserving = observeGitGutterModel(mountedEditor, render, () => {
      markers.clear()
      setChange(null)
    })
    const subscriptions: { dispose: () => void }[] = []
    if (editable) {
      subscriptions.push(
        mountedEditor.onMouseDown((event) => {
          const marker = event.target.element?.closest(`.${gutterMarker}`)
          if (event.event.leftButton && marker && event.target.position) {
            const rect = marker.getBoundingClientRect()
            show(event.target.position.lineNumber, rect.right, event.event.browserEvent.clientY)
          }
        }),
        mountedEditor.onDidScrollChange(() => setChange(null)),
        mountedEditor.addAction({
          id: 'orca.gitGutter.showChange',
          label,
          contextMenuGroupId: 'navigation',
          run: (instance) => {
            const position = instance.getPosition()
            const rect = instance.getDomNode()?.getBoundingClientRect()
            const visible = position && instance.getScrolledVisiblePosition(position)
            if (position && rect && visible) {
              show(
                position.lineNumber,
                rect.left + instance.getLayoutInfo().contentLeft,
                rect.top + visible.top + visible.height
              )
            }
          }
        })
      )
    }
    return () => {
      stopObserving()
      subscriptions.forEach((subscription) => subscription.dispose())
      decorations.clear()
      setChange(null)
    }
  }, [mountedEditor, baseline, editable, label, added, modified, deleted])

  return { change, close: () => setChange(null) }
}

function observeGitGutterModel(
  instance: editor.IStandaloneCodeEditor,
  render: () => void,
  invalidate: () => void
): () => void {
  let timer: ReturnType<typeof setTimeout>
  const refresh = (): void => {
    invalidate()
    clearTimeout(timer)
    timer = setTimeout(render, 200)
  }
  const model = instance.onDidChangeModel(refresh)
  const content = instance.onDidChangeModelContent(refresh)
  refresh()
  return () => {
    clearTimeout(timer)
    model.dispose()
    content.dispose()
  }
}

function gutterDecoration(
  start: number,
  end: number,
  kind: 'added' | 'modified' | 'deleted',
  label: string
): editor.IModelDeltaDecoration {
  return {
    range: { startLineNumber: start, startColumn: 1, endLineNumber: end, endColumn: 1 },
    options: {
      isWholeLine: true,
      linesDecorationsClassName: `${gutterMarker} orca-git-gutter-${kind}`,
      linesDecorationsTooltip: label,
      zIndex: kind === 'deleted' ? 1 : 0
    }
  }
}
