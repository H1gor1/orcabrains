import type { KeybindingDefinition } from './types'
import { platformBindings } from './definitions-support'

export const QUICK_OPEN_KEYBINDING: KeybindingDefinition = {
  id: 'worktree.quickOpen',
  title: 'Search Everywhere',
  group: 'Global',
  scope: 'global',
  searchKeywords: ['shortcut', 'global', 'file', 'quick open', 'search everywhere', 'double shift'],
  defaultBindings: {
    darwin: ['Mod+P', 'Mod+Shift+O', 'DoubleTap+Shift'],
    linux: ['Mod+P', 'Mod+Shift+N', 'DoubleTap+Shift'],
    win32: ['Mod+P', 'Mod+Shift+N', 'DoubleTap+Shift']
  },
  implicitDefaultYields: true
}

export const SEARCH_KEYBINDING_DEFINITIONS: readonly KeybindingDefinition[] = [
  {
    id: 'worktree.palette',
    title: 'Search everything',
    group: 'Global',
    scope: 'global',
    searchKeywords: ['shortcut', 'global', 'search', 'palette', 'switch worktree', 'jump'],
    defaultBindings: platformBindings(['Mod+K']),
    implicitDefaultYields: true
  },
  {
    id: 'worktree.actions',
    title: 'Find Action',
    group: 'Global',
    scope: 'global',
    searchKeywords: ['shortcut', 'search', 'action', 'command', 'palette'],
    defaultBindings: platformBindings(['Mod+Shift+A']),
    implicitDefaultYields: true
  }
]
