import type { KeybindingOverrides, KeybindingPreset } from './types'

export function normalizeKeybindingPreset(value: unknown): KeybindingPreset {
  return value === 'vscode' || value === 'intellij' ? value : 'default'
}

export function getKeymapPresetBindings(
  preset: KeybindingPreset,
  platform: NodeJS.Platform
): KeybindingOverrides {
  if (preset === 'vscode') {
    return {
      'worktree.palette': ['Mod+Shift+P', 'DoubleTap+Shift'],
      'worktree.quickOpen': ['Mod+P'],
      'app.settings': ['Mod+Comma']
    }
  }
  if (preset === 'intellij') {
    return {
      'worktree.palette': ['DoubleTap+Shift'],
      'worktree.quickOpen': ['Mod+Shift+N'],
      'worktree.actions': ['Mod+Shift+A'],
      'app.settings': [platform === 'darwin' ? 'Mod+Comma' : 'Ctrl+Alt+S'],
      'sidebar.explorer.toggle': [platform === 'darwin' ? 'Mod+1' : 'Alt+1'],
      ...(platform === 'darwin'
        ? { 'workspace.create': ['Mod+N'], 'workspace.selectByIndex': [] }
        : { 'tab.selectByIndex': [] })
    }
  }
  return {}
}
