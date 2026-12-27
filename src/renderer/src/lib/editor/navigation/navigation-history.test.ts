import { describe, expect, it } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { EditorNavigationHistory, type EditorNavigationLocation } from './navigation-history'

function loc(
  filePath: string,
  line: number,
  column = 1,
  overrides: Partial<EditorNavigationLocation> = {}
): EditorNavigationLocation {
  return {
    worktreeId: 'wt-1',
    filePath,
    relativePath: filePath.replace(/^\/repo\//, ''),
    runtimeEnvironmentId: null,
    line,
    column,
    mode: 'edit',
    ...overrides
  }
}

describe('EditorNavigationHistory', () => {
  it('navigates back and forward to exact cross-file positions', () => {
    const history = new EditorNavigationHistory()
    const origin = loc('/repo/src/Main.java', 18, 25)
    const target = loc('/repo/src/Service.java', 42, 12)

    history.record(origin)
    history.record(target, { forceNewEntry: true })

    expect(history.canGoBack('wt-1')).toBe(true)
    expect(history.canGoForward('wt-1')).toBe(false)

    expect(history.back('wt-1', target)).toEqual(origin)
    expect(history.canGoBack('wt-1')).toBe(false)
    expect(history.canGoForward('wt-1')).toBe(true)

    expect(history.forward('wt-1', origin)).toEqual(target)
    expect(history.canGoBack('wt-1')).toBe(true)
    expect(history.canGoForward('wt-1')).toBe(false)
  })

  it('coalesces nearby same-file moves unless forceNewEntry is set', () => {
    const history = new EditorNavigationHistory()
    history.record(loc('/repo/A.java', 10, 4))
    history.record(loc('/repo/A.java', 15, 8))
    expect(history.canGoBack('wt-1')).toBe(false)

    history.record(loc('/repo/A.java', 18, 2), { forceNewEntry: true })
    expect(history.canGoBack('wt-1')).toBe(true)
    expect(history.back('wt-1')).toEqual(loc('/repo/A.java', 15, 8))
  })

  it('ignores recordings during runRestoring and preserves forward stack', () => {
    const history = new EditorNavigationHistory()
    history.record(loc('/repo/A.java', 10, 1))
    history.record(loc('/repo/B.java', 30, 5), { forceNewEntry: true })
    history.back('wt-1')

    history.runRestoring(() => {
      expect(history.isRestoring()).toBe(true)
      history.record(loc('/repo/C.java', 99, 1), { forceNewEntry: true })
    })

    expect(history.isRestoring()).toBe(false)
    expect(history.canGoForward('wt-1')).toBe(true)
    expect(history.forward('wt-1')).toEqual(loc('/repo/B.java', 30, 5))
  })

  it('returns to state.current first when user manually switched tabs', () => {
    const history = new EditorNavigationHistory()
    const a = loc('/repo/A.java', 12, 3)
    const b = loc('/repo/B.java', 50, 7)
    history.record(a)

    expect(history.back('wt-1', b)).toEqual(a)
    expect(history.forward('wt-1', a)).toEqual(b)
  })

  it('rekeys edit entries across current, back, and forward on rename without touching diffs', () => {
    const history = new EditorNavigationHistory()
    const editOld = loc('/repo/Old.java', 14, 9)
    const diffOld = loc('/repo/Old.java', 20, 1, { mode: 'diff', diffSide: 'modified' })
    const other = loc('/repo/Other.java', 3, 2)

    history.record(editOld)
    history.record(diffOld, { forceNewEntry: true })
    history.record(other, { forceNewEntry: true })
    history.back('wt-1')

    const byId = new Map<string, OpenFile>([
      [
        'file-1',
        {
          id: 'file-1',
          worktreeId: 'wt-1',
          filePath: '/repo/Old.java',
          relativePath: 'Old.java',
          language: 'java',
          mode: 'edit',
          isDirty: false
        } as OpenFile
      ]
    ])
    history.rekeyOpenFiles(byId, [
      {
        oldFileId: 'file-1',
        newFileId: 'file-2',
        oldFilePath: '/repo/Old.java',
        newFilePath: '/repo/Renamed.java',
        newRelativePath: 'Renamed.java'
      }
    ])

    // Current is still the untouched diff entry; back is the rekeyed edit entry.
    expect(history.back('wt-1')).toEqual({
      ...editOld,
      filePath: '/repo/Renamed.java',
      relativePath: 'Renamed.java'
    })
    expect(history.forward('wt-1')).toEqual(diffOld)
  })

  it('bounds history entries per worktree and isolates worktrees', () => {
    const history = new EditorNavigationHistory()
    for (let i = 1; i <= 75; i++) {
      history.record(loc('/repo/A.java', i * 20, 1))
    }
    history.record(loc('/repo/B.java', 5, 1, { worktreeId: 'wt-2' }))

    let steps = 0
    while (history.back('wt-1')) {
      steps += 1
    }
    expect(steps).toBe(60)
    expect(history.canGoBack('wt-2')).toBe(false)
  })
})
