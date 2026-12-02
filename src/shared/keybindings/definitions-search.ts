import type { KeybindingDefinition } from './types'
import { platformBindings } from './definitions-support'

export const SEARCH_KEYBINDING_DEFINITIONS: readonly KeybindingDefinition[] = [
  {
    id: 'worktree.palette',
    title: 'Search everything',
    group: 'Global',
    scope: 'global',
    searchKeywords: ['shortcut', 'global', 'search', 'palette', 'switch worktree', 'jump'],
    defaultBindings: platformBindings(['Mod+K', 'DoubleTap+Shift']),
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
