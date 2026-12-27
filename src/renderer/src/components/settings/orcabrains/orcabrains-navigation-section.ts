import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { SettingsNavSection } from '../navigation/settings-navigation-types'
import type { SettingsNavigationBuildOptions } from '../navigation/settings-navigation-build-options'
import { OrcaLogoSettingsIcon } from '../page/orca-logo-settings-icon'
import { getOrcaBrainsPaneSearchEntries } from './orcabrains-search'

export function buildOrcaBrainsSettingsSections(
  { isWebClient, worktreeCardStyleInSettings }: SettingsNavigationBuildOptions,
  t: Translate = translate
): SettingsNavSection[] {
  const searchEntries = getOrcaBrainsPaneSearchEntries(
    { isWebClient, worktreeCardStyleInSettings },
    t
  )
  if (searchEntries.length === 0) {
    return []
  }
  return [
    {
      id: 'orcabrains',
      title: t('settings.orcabrains.title', 'OrcaBrains'),
      description: t(
        'settings.orcabrains.description',
        'Layout, editor, keymap, and update settings specific to OrcaBrains.'
      ),
      icon: OrcaLogoSettingsIcon,
      searchEntries,
      group: 'setup'
    }
  ]
}
