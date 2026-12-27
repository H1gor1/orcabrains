import { afterEach, beforeEach, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { registerPendingEditorFlush } from '@/components/editor/save/flush/editor-pending-flush'
import { makeWorktree } from '../../worktrees/worktree.test-fixture'

// Shipped builds keep ORCA_LAYOUT_OWNER off, so closeFile itself must drop the tab.
const NOTE = '/repo/note.md'
const initial = useAppStore.getState()
const state = () => useAppStore.getState()
const open = () =>
  state().openFile(
    {
      filePath: NOTE,
      relativePath: 'note.md',
      worktreeId: 'wt-1',
      language: 'markdown',
      mode: 'edit'
    },
    { preview: false }
  )
const tabs = () => state().unifiedTabsByWorktree['wt-1'] ?? []

beforeEach(() => {
  useAppStore.setState({
    worktreesByRepo: { repo: [makeWorktree({ id: 'wt-1', repoId: 'repo', path: '/repo' })] },
    activeWorktreeId: 'wt-1'
  })
})
afterEach(() => useAppStore.setState(initial, true))

it('closes the tab with its file', () => {
  const fileId = open()
  expect(tabs()).toHaveLength(1)
  state().closeFile(fileId!)
  expect(tabs()).toHaveLength(0)
  expect(state().openFiles).toHaveLength(0)
})

it('restores text whose flush was still pending when the file closed', () => {
  const fileId = open()!
  const release = registerPendingEditorFlush(fileId, () => {
    state().setEditorDraft(fileId, 'typed late')
    state().markFileDirty(fileId, true)
  })
  state().closeFile(fileId)
  release()
  expect(tabs()).toHaveLength(0)
  const reopened = open()!
  expect(state().editorDrafts[reopened]).toBe('typed late')
})
