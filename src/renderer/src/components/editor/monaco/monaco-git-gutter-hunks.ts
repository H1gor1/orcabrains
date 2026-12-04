import { diffArrays } from 'diff'
import type { IRange } from 'monaco-editor'
import { splitBlameLines } from '../blame/blame-line-mapping'

export type GitGutterHunk = {
  start: number
  before: string[]
  after: string[]
}

export function getGitGutterHunks(baseline: string, lines: string[]): GitGutterHunk[] {
  const changes = diffArrays(splitBlameLines(baseline), lines, { timeout: 35 })
  const hunks: GitGutterHunk[] = []
  let line = 1
  let hunk: GitGutterHunk | undefined
  for (const change of changes ?? []) {
    if (!change.added && !change.removed) {
      line += change.count
      hunk = undefined
      continue
    }
    if (!hunk) {
      hunk = { start: line, before: [], after: [] }
      hunks.push(hunk)
    }
    if (change.removed) {
      hunk.before = change.value
    } else {
      hunk.after = change.value
      line += change.count
    }
  }
  return hunks
}

export function getGitGutterRollback(
  hunk: GitGutterHunk,
  lines: string[],
  eol: string
): { range: IRange; text: string } {
  const lastLine = lines.length
  const end = hunk.start + hunk.after.length
  if (end <= lastLine) {
    return {
      range: {
        startLineNumber: hunk.start,
        startColumn: 1,
        endLineNumber: end,
        endColumn: 1
      },
      text: hunk.before.length ? hunk.before.join(eol) + eol : ''
    }
  }
  const previousLine = hunk.start - 1
  return {
    range: {
      startLineNumber: previousLine || 1,
      startColumn: previousLine ? lines[previousLine - 1].length + 1 : 1,
      endLineNumber: lastLine,
      endColumn: lines[lastLine - 1].length + 1
    },
    text: (previousLine && hunk.before.length ? eol : '') + hunk.before.join(eol)
  }
}
