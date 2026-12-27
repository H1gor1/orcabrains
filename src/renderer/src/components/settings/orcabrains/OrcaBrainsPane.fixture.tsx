import { defineFixture } from '../../../component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { useAppStore } from '@/store'
import { ActiveSettingsSectionProvider, SettingsSection } from '../section-layout/SettingsSection'
import { OrcaBrainsPane } from './OrcaBrainsPane'

function stubOrcaBrainsApis(): void {
  Object.assign(window.api.updater, {
    getVersion: async () => '1.4.296-orcabrains',
    check: async () => undefined,
    download: async () => undefined,
    quitAndInstall: async () => undefined
  })
  Object.assign(window.api.gh, {
    checkOrcaStarred: async () => false
  })
}

const FIXTURE_SETTINGS = {
  ...getDefaultSettings('/tmp/orca-fixture'),
  swapSidebarPositions: false,
  worktreeCardStyleInSettings: true,
  editorInlineBlame: true
}

function FixtureHarness(): React.JSX.Element {
  const settings = useAppStore((state) => state.settings) ?? FIXTURE_SETTINGS
  const updateSettings = useAppStore((state) => state.updateSettings)
  return (
    <div className="settings-view-shell bg-background p-6">
      <ActiveSettingsSectionProvider value="orcabrains">
        <div className="mx-auto flex w-full max-w-[720px] flex-col gap-6">
          <SettingsSection
            id="orcabrains"
            title="OrcaBrains"
            description="Layout, editor, keymap, and update settings specific to OrcaBrains."
          >
            <OrcaBrainsPane settings={settings} updateSettings={updateSettings} />
          </SettingsSection>
        </div>
      </ActiveSettingsSectionProvider>
    </div>
  )
}

export const desktopDefault = defineFixture({
  width: 760,
  setup: stubOrcaBrainsApis,
  store: {
    settings: FIXTURE_SETTINGS,
    updateStatus: { state: 'not-available' },
    runtimeEnvironments: [],
    remoteServerUpdates: new Map(),
    keybindingSnapshot: {
      path: '~/.orca/keybindings.json',
      preset: 'intellij',
      platform: 'linux',
      exists: true,
      overrides: {},
      defaultOverrides: {},
      commonOverrides: {},
      platformOverrides: {},
      diagnostics: []
    },
    refreshRemoteServerUpdates: async () => undefined
  },
  render: () => <FixtureHarness />
})
