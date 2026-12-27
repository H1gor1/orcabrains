import type { editor } from 'monaco-editor'
import { monacoTypographyOptions } from '@/lib/editor/appearance/editor-typography'
import { PLUGIN_SYNTAX_EDITOR_OPTIONS } from '@/lib/monaco-languages/plugin-syntax-editor-options'
import type { EditorTypography } from '../../../../../../shared/editor/editor-typography'
import { monacoFindOptions } from '../../monaco/monaco-find-options'
import { buildEditorUnicodeHighlightOptions } from '../../monaco/editor-unicode-highlight-options'
import { diffEditorScrollbarOptions } from './diff-editor-scrollbar-options'
import { buildDiffEditorWhitespaceOptions } from './diff-editor-whitespace-options'
import { buildDiffEditorWordWrapOptions } from './diff-editor-word-wrap-options'
import { buildDiffEditorHideUnchangedOptions } from './diff-editor-hide-unchanged-options'

export function buildDiffEditorConstructionOptions(params: {
  language: string
  editable: boolean | undefined
  sideBySide: boolean
  diffTypography: EditorTypography
  diffWordWrap: boolean | undefined
  diffShowWhitespace: boolean | undefined
  diffCollapseUnchangedRegions: boolean | undefined
}): editor.IDiffEditorConstructionOptions {
  return {
    dropIntoEditor: { enabled: false },
    readOnly: !params.editable,
    originalEditable: false,
    renderSideBySide: params.sideBySide,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    ...PLUGIN_SYNTAX_EDITOR_OPTIONS,
    ...monacoTypographyOptions(params.diffTypography),
    lineNumbers: 'on',
    ...buildDiffEditorWordWrapOptions(params.diffWordWrap),
    ...buildDiffEditorWhitespaceOptions(params.diffShowWhitespace),
    ...buildDiffEditorHideUnchangedOptions(params.diffCollapseUnchangedRegions),
    automaticLayout: true,
    renderOverviewRuler: true,
    scrollbar: diffEditorScrollbarOptions,
    padding: { top: 0 },
    find: monacoFindOptions,
    unicodeHighlight: buildEditorUnicodeHighlightOptions(params.language)
  }
}
