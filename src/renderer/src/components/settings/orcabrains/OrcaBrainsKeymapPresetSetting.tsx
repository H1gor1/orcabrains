import type React from 'react'
import { toast } from 'sonner'
import { useAppStore } from '../../../store/index'
import { useTranslate } from '@/i18n/use-translate'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../ui/select'
import { SettingsRow } from '../form-controls/SettingsFormControls'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import { getKeymapPresetSearchEntry } from './orcabrains-search'
import { ORCABRAINS_SETTING_ANCHORS } from './orcabrains-setting-anchors'

type OrcaBrainsKeymapPresetSettingProps = {
  forceVisible?: boolean
}

export function OrcaBrainsKeymapPresetSetting({
  forceVisible = false
}: OrcaBrainsKeymapPresetSettingProps): React.JSX.Element {
  const t = useTranslate()
  const keybindingSnapshot = useAppStore((state) => state.keybindingSnapshot)
  const setKeybindingSnapshot = useAppStore((state) => state.setKeybindingSnapshot)
  const entry = getKeymapPresetSearchEntry()

  return (
    <SearchableSetting
      id={ORCABRAINS_SETTING_ANCHORS.keymapPreset}
      title={entry.title}
      description={entry.description}
      keywords={entry.keywords}
      forceVisible={forceVisible}
    >
      <SettingsRow
        label={entry.title}
        description={entry.description}
        control={
          <Select
            value={keybindingSnapshot?.preset ?? 'default'}
            onValueChange={(value) => {
              if (value !== 'default' && value !== 'vscode' && value !== 'intellij') {
                return
              }
              void window.api.keybindings
                .setPreset(value)
                .then(setKeybindingSnapshot)
                .catch((error: unknown) => {
                  toast.error(
                    error instanceof Error
                      ? error.message
                      : t('settings.shortcuts.presetFailed', 'Failed to change keymap preset.')
                  )
                })
            }}
          >
            <SelectTrigger size="sm" className="w-[180px]" aria-label={entry.title}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="default">
                {t('settings.shortcuts.presets.default', 'Orca')}
              </SelectItem>
              <SelectItem value="vscode">
                {t('settings.shortcuts.presets.vscode', 'VS Code')}
              </SelectItem>
              <SelectItem value="intellij">
                {t('settings.shortcuts.presets.intellij', 'IntelliJ')}
              </SelectItem>
            </SelectContent>
          </Select>
        }
      />
    </SearchableSetting>
  )
}
