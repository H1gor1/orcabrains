import { useEffect } from 'react'
import { editor, KeyCode, KeyMod } from 'monaco-editor'
import { useAppStore } from '@/store'
import { useIdeBottomDockStore } from '../../ide-bottom-dock/ide-bottom-dock-state'
import { useTranslate } from '@/i18n/use-translate'
import {
  resolveSourceCopy,
  type WorkspaceResource
} from '@/lib/workspace/ownership/workspace-copy-owner'
import { EMPTY_NODE_BREAKPOINTS, useNodeBreakpoints } from '../../ide-debug/node-breakpoints'
import { isWslUncPath } from '../../../../../shared/file-access/wsl-paths'
import './monaco-debug-breakpoints.css'

const breakpointGlyphClass = 'orca-debug-breakpoint'

export function useMonacoDebugBreakpoints(
  mountedEditor: editor.IStandaloneCodeEditor | null,
  filePath: string,
  relativePath: string,
  worktreeId: string | undefined,
  source: WorkspaceResource,
  editable: boolean
): boolean {
  const t = useTranslate()
  const hasDebugger = /\.java$/i.test(relativePath)
    ? Boolean(window.api.javaDebug)
    : /\.(?:[cm]?[jt]s)$/i.test(relativePath) && Boolean(window.api.nodeDebug)
  const isLocal = useAppStore((state) => {
    if (!editable || !worktreeId || !hasDebugger || isWslUncPath(filePath)) {
      return false
    }
    const copy = resolveSourceCopy(state, worktreeId, source)
    return (
      copy.kind === 'resolved' && copy.owner.endpoint.kind === 'self' && copy.owner.at === 'local'
    )
  })
  const toggleLabel = t('ide.debug.toggleBreakpoint', 'Toggle Breakpoint')
  const executionLine = useIdeBottomDockStore((state) => {
    const location = worktreeId ? state.activeDebugByWorktree[worktreeId]?.executionLocation : null
    return isLocal && location?.file === relativePath ? location.line : null
  })

  useEffect(() => {
    if (!mountedEditor || executionLine === null) {
      return
    }
    const decorations = mountedEditor.createDecorationsCollection([
      {
        range: {
          startLineNumber: executionLine,
          startColumn: 1,
          endLineNumber: executionLine,
          endColumn: 1
        },
        options: {
          isWholeLine: true,
          className: 'orca-debug-execution-line'
        }
      }
    ])
    return () => decorations.clear()
  }, [mountedEditor, executionLine, relativePath])

  useEffect(() => {
    if (!isLocal || !mountedEditor || !worktreeId) {
      return
    }
    const decorations = mountedEditor.createDecorationsCollection()
    const render = (): void => {
      const model = mountedEditor.getModel()
      const points = useNodeBreakpoints.getState().byWorkspace[worktreeId] ?? EMPTY_NODE_BREAKPOINTS
      decorations.set(
        model
          ? points
              .filter(({ file, line }) => file === relativePath && line <= model.getLineCount())
              .map(({ line }) => ({
                range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 },
                options: {
                  description: breakpointGlyphClass,
                  glyphMarginClassName: breakpointGlyphClass
                }
              }))
          : []
      )
    }
    const toggle = (line: number): void => {
      useNodeBreakpoints.getState().toggle(worktreeId, relativePath, line)
    }
    const unsubscribe = useNodeBreakpoints.subscribe((state, previous) => {
      if (state.byWorkspace[worktreeId] !== previous.byWorkspace[worktreeId]) {
        render()
      }
    })
    const mouse = mountedEditor.onMouseDown((event) => {
      if (
        event.event.leftButton &&
        event.target.type === editor.MouseTargetType.GUTTER_GLYPH_MARGIN &&
        event.target.position
      ) {
        toggle(event.target.position.lineNumber)
      }
    })
    const action = mountedEditor.addAction({
      id: 'orca.debug.toggleBreakpoint',
      label: toggleLabel,
      keybindings: [KeyMod.CtrlCmd | KeyCode.F8],
      contextMenuGroupId: 'navigation',
      run: (instance) => {
        const position = instance.getPosition()
        if (position) {
          toggle(position.lineNumber)
        }
      }
    })
    render()
    return () => {
      action.dispose()
      mouse.dispose()
      unsubscribe()
      decorations.clear()
    }
  }, [isLocal, mountedEditor, relativePath, toggleLabel, worktreeId])
  return isLocal
}
