import type { SettingsSearchEntry } from '../search/settings-search'
import { createLocalizedCatalog } from '@/i18n/localized-catalog'
import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import { translateSearchKeyword } from '../search/settings-search-keywords'
import { getGeneralSupportSearchEntries } from '../general/general-support-search'
import {
  getGeneralUpdateSearchEntries,
  getGeneralUpdatesHeadingSearchEntries
} from '../general/general-search'
import { ORCABRAINS_SETTING_ANCHORS } from './orcabrains-setting-anchors'

export const getSwapSidebarPositionsEntry = createLocalizedCatalog((): SettingsSearchEntry => ({
  targetSectionId: ORCABRAINS_SETTING_ANCHORS.swapSidebarPositions,
  title: translate('settings.appearance.swapSidebarPositions.title', 'Swap sidebar positions'),
  description: translate(
    'settings.appearance.swapSidebarPositions.description',
    'Show Worktrees on the right and Files and Git on the left.'
  ),
  keywords: [
    ...translateSearchKeyword('settings.appearance.swapSidebarPositions.keyword.layout', 'layout'),
    ...translateSearchKeyword('settings.appearance.swapSidebarPositions.keyword.panels', 'panels'),
    ...translateSearchKeyword('auto.components.settings.appearance.search.5bff6a2ef0', 'sidebar')
  ]
}))

export const getWorktreeCardStyleEntry = createLocalizedCatalog((): SettingsSearchEntry => ({
  targetSectionId: ORCABRAINS_SETTING_ANCHORS.worktreeCardStyle,
  title: translate(
    'auto.components.settings.experimental.search.worktreeCardStyle.title',
    'Card style'
  ),
  description: translate(
    'auto.components.settings.experimental.search.worktreeCardStyle.description',
    'Choose how workspace cards look in the sidebar.'
  ),
  keywords: [
    ...translateSearchKeyword(
      'auto.components.settings.experimental.search.newWorktreeCardStyle.card',
      'card'
    ),
    ...translateSearchKeyword(
      'auto.components.settings.experimental.search.newWorktreeCardStyle.cards',
      'cards'
    ),
    ...translateSearchKeyword(
      'auto.components.settings.experimental.search.newWorktreeCardStyle.worktree',
      'worktree'
    ),
    ...translateSearchKeyword(
      'auto.components.settings.experimental.search.newWorktreeCardStyle.worktrees',
      'worktrees'
    ),
    ...translateSearchKeyword(
      'auto.components.settings.experimental.search.newWorktreeCardStyle.metadata',
      'metadata'
    ),
    ...translateSearchKeyword(
      'auto.components.settings.experimental.search.newWorktreeCardStyle.status',
      'status'
    ),
    ...translateSearchKeyword(
      'auto.components.settings.experimental.search.newWorktreeCardStyle.menu',
      'menu'
    ),
    ...translateSearchKeyword('auto.components.settings.appearance.search.5bff6a2ef0', 'sidebar'),
    ...translateSearchKeyword(
      'auto.components.settings.ExperimentalPane.worktreeCardStyle.classic',
      'Classic'
    ),
    ...translateSearchKeyword('settings.appearance.worktreeCardStyle.prFocused', 'PR focused'),
    ...translateSearchKeyword('settings.appearance.worktreeCardStyle.minimal', 'Minimal')
  ]
}))

export const getInlineBlameSearchEntry = createLocalizedCatalog((): SettingsSearchEntry => ({
  targetSectionId: ORCABRAINS_SETTING_ANCHORS.inlineBlame,
  title: translate('settings.general.inlineBlameTitle', 'Inline git blame'),
  description: translate(
    'settings.general.inlineBlameDescription',
    'Show the author, relative time, and commit subject at the end of the cursor line.'
  ),
  keywords: [
    ...translateSearchKeyword('settings.general.inlineBlameKeywordBlame', 'blame'),
    ...translateSearchKeyword('settings.general.inlineBlameKeywordGit', 'git'),
    ...translateSearchKeyword('settings.general.inlineBlameKeywordAuthor', 'author'),
    ...translateSearchKeyword('settings.general.inlineBlameKeywordAnnotation', 'annotation')
  ]
}))

export const getKeymapPresetSearchEntry = createLocalizedCatalog((): SettingsSearchEntry => ({
  targetSectionId: ORCABRAINS_SETTING_ANCHORS.keymapPreset,
  title: translate('settings.shortcuts.keymap', 'Keymap preset'),
  description: translate(
    'settings.shortcuts.keymapDescription',
    'Use familiar shortcuts for supported actions. Custom shortcuts take precedence.'
  ),
  keywords: [
    ...translateSearchKeyword('settings.orcabrains.keymapKeywordKeymap', 'keymap'),
    ...translateSearchKeyword('settings.orcabrains.keymapKeywordPreset', 'preset'),
    ...translateSearchKeyword('settings.orcabrains.keymapKeywordShortcuts', 'shortcuts'),
    ...translateSearchKeyword('settings.shortcuts.presets.vscode', 'VS Code'),
    ...translateSearchKeyword('settings.shortcuts.presets.intellij', 'IntelliJ'),
    ...translateSearchKeyword('settings.shortcuts.presets.default', 'Orca')
  ]
}))

export function getOrcaBrainsUpdatesCardSearchEntries(): SettingsSearchEntry[] {
  return [
    ...getGeneralUpdatesHeadingSearchEntries().map((entry) => ({
      ...entry,
      targetSectionId: ORCABRAINS_SETTING_ANCHORS.updates
    })),
    ...getGeneralUpdateSearchEntries().map((entry) => ({
      ...entry,
      targetSectionId: ORCABRAINS_SETTING_ANCHORS.updates
    })),
    ...getGeneralSupportSearchEntries().map((entry) => ({
      ...entry,
      targetSectionId: ORCABRAINS_SETTING_ANCHORS.updates
    }))
  ]
}

export type OrcaBrainsPaneSearchOptions = {
  isWebClient: boolean
  worktreeCardStyleInSettings: boolean
}

export function getOrcaBrainsPaneSearchEntries(
  options: OrcaBrainsPaneSearchOptions,
  t: Translate = translate
): SettingsSearchEntry[] {
  const layoutGroupEntries: SettingsSearchEntry[] = [
    ...(!options.isWebClient ? [getSwapSidebarPositionsEntry()] : []),
    ...(options.worktreeCardStyleInSettings ? [getWorktreeCardStyleEntry()] : [])
  ]
  return [
    ...(layoutGroupEntries.length > 0
      ? [
          { title: t('settings.orcabrains.groups.layout', 'Layout & sidebar') },
          ...layoutGroupEntries
        ]
      : []),
    { title: t('settings.orcabrains.groups.editorAndShortcuts', 'Editor & shortcuts') },
    getInlineBlameSearchEntry(),
    getKeymapPresetSearchEntry(),
    ...getOrcaBrainsUpdatesCardSearchEntries()
  ]
}
