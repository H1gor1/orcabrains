import { translate } from '@/i18n/i18n'
import type { Translate } from '@/i18n/use-translate'
import type { SettingsRenderContext } from '../page/settings-render-context'
import { SettingsSection } from '../section-layout/SettingsSection'
import { OrcaBrainsPane } from './OrcaBrainsPane'

export function renderOrcaBrainsSettingsSection(
  context: SettingsRenderContext,
  t: Translate = translate
): React.JSX.Element | null {
  const { model, navigation, view } = context
  const searchEntries = navigation.getSectionSearchEntries('orcabrains')
  if (searchEntries.length === 0) {
    return null
  }
  return (
    <SettingsSection
      id="orcabrains"
      title={t('settings.orcabrains.title', 'OrcaBrains')}
      description={t(
        'settings.orcabrains.description',
        'Layout, editor, keymap, and update settings specific to OrcaBrains.'
      )}
      searchEntries={searchEntries}
    >
      {view.isSectionMounted('orcabrains') ? (
        <OrcaBrainsPane settings={model.settings} updateSettings={model.updateSettings} />
      ) : null}
    </SettingsSection>
  )
}
