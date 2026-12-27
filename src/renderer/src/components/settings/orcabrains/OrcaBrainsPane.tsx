import type React from 'react'
import { useEffect, useRef } from 'react'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { isWebClientLocation } from '@/app-shell/platform/web-client-location'
import { isWorktreeCardStyleInSettings } from '@/store/appearance/worktree-card-style'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '../../../store/index'
import { WorktreeCardStyleSetting } from './WorktreeCardStyleSetting'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import { GeneralSupportStarAction } from '../general/GeneralSupportSection'
import { matchesSettingsSearch } from '../search/settings-search'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { GeneralUpdateSettingsSection } from '../updates/GeneralUpdateSettingsSection'
import { OrcaBrainsKeymapPresetSetting } from './OrcaBrainsKeymapPresetSetting'
import {
  getInlineBlameSearchEntry,
  getKeymapPresetSearchEntry,
  getOrcaBrainsUpdatesCardSearchEntries,
  getSwapSidebarPositionsEntry,
  getWorktreeCardStyleEntry
} from './orcabrains-search'
import { ORCABRAINS_SETTING_ANCHORS } from './orcabrains-setting-anchors'

type OrcaBrainsPaneProps = {
  settings: GlobalSettings
  updateSettings: (updates: Partial<GlobalSettings>) => void
}

export function OrcaBrainsPane({
  settings,
  updateSettings
}: OrcaBrainsPaneProps): React.JSX.Element {
  const t = useTranslate()
  const searchQuery = useAppStore((state) => state.settingsSearchQuery)
  const refreshRemoteUpdates = useAppStore((state) => state.refreshRemoteServerUpdates)
  const remoteUpdatesRequested = useRef(false)
  const isWebClient = isWebClientLocation()

  const swapSidebarPositionsEntry = isWebClient ? undefined : getSwapSidebarPositionsEntry()
  const worktreeCardStyleEntry = isWorktreeCardStyleInSettings(settings)
    ? getWorktreeCardStyleEntry()
    : undefined
  const inlineBlameEntry = getInlineBlameSearchEntry()
  const keymapPresetEntry = getKeymapPresetSearchEntry()

  const layoutTitle = t('settings.orcabrains.groups.layout', 'Layout & sidebar')
  const editorAndShortcutsTitle = t(
    'settings.orcabrains.groups.editorAndShortcuts',
    'Editor & shortcuts'
  )

  const layoutEntries = [
    ...(swapSidebarPositionsEntry ? [swapSidebarPositionsEntry] : []),
    ...(worktreeCardStyleEntry ? [worktreeCardStyleEntry] : [])
  ]
  const showLayoutGroup =
    layoutEntries.length > 0 &&
    matchesSettingsSearch(searchQuery, [{ title: layoutTitle }, ...layoutEntries])
  const layoutHeadingMatches = matchesSettingsSearch(searchQuery, { title: layoutTitle })

  const showEditorGroup = matchesSettingsSearch(searchQuery, [
    { title: editorAndShortcutsTitle },
    inlineBlameEntry,
    keymapPresetEntry
  ])
  const editorHeadingMatches = matchesSettingsSearch(searchQuery, {
    title: editorAndShortcutsTitle
  })

  const showUpdatesGroup = matchesSettingsSearch(
    searchQuery,
    getOrcaBrainsUpdatesCardSearchEntries()
  )

  useEffect(() => {
    if (showUpdatesGroup && !remoteUpdatesRequested.current) {
      remoteUpdatesRequested.current = true
      void refreshRemoteUpdates()
    }
  }, [showUpdatesGroup, refreshRemoteUpdates])

  return (
    <>
      {showLayoutGroup ? (
        <SettingsGroup title={layoutTitle}>
          {swapSidebarPositionsEntry ? (
            <SearchableSetting
              id={ORCABRAINS_SETTING_ANCHORS.swapSidebarPositions}
              title={swapSidebarPositionsEntry.title}
              description={swapSidebarPositionsEntry.description}
              keywords={swapSidebarPositionsEntry.keywords}
              forceVisible={layoutHeadingMatches}
            >
              <SettingsSwitchRow
                label={swapSidebarPositionsEntry.title}
                description={swapSidebarPositionsEntry.description}
                checked={settings.swapSidebarPositions === true}
                onChange={() =>
                  updateSettings({ swapSidebarPositions: settings.swapSidebarPositions !== true })
                }
              />
            </SearchableSetting>
          ) : null}
          {worktreeCardStyleEntry ? (
            <WorktreeCardStyleSetting
              entry={worktreeCardStyleEntry}
              settings={settings}
              updateSettings={updateSettings}
              forceVisible={layoutHeadingMatches}
            />
          ) : null}
        </SettingsGroup>
      ) : null}

      {showEditorGroup ? (
        <SettingsGroup title={editorAndShortcutsTitle}>
          <SearchableSetting
            id={ORCABRAINS_SETTING_ANCHORS.inlineBlame}
            title={inlineBlameEntry.title}
            description={inlineBlameEntry.description}
            keywords={inlineBlameEntry.keywords}
            forceVisible={editorHeadingMatches}
          >
            <SettingsSwitchRow
              label={inlineBlameEntry.title}
              description={inlineBlameEntry.description}
              checked={settings.editorInlineBlame}
              onChange={() => updateSettings({ editorInlineBlame: !settings.editorInlineBlame })}
            />
          </SearchableSetting>
          <OrcaBrainsKeymapPresetSetting forceVisible={editorHeadingMatches} />
        </SettingsGroup>
      ) : null}

      {showUpdatesGroup ? (
        <div id={ORCABRAINS_SETTING_ANCHORS.updates}>
          <GeneralUpdateSettingsSection headerAction={<GeneralSupportStarAction />} />
        </div>
      ) : null}
    </>
  )
}
