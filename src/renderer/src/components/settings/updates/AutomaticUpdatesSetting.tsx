import { useId, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import {
  automaticUpdateSettingsForMode,
  resolveAutomaticUpdateMode,
  type AutomaticUpdateMode
} from '../../../../../shared/updater/automatic-update-mode'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../ui/tooltip'
import { SettingsRow, SettingsSegmentedControl } from '../form-controls/SettingsFormControls'
import { SearchableSetting } from '../section-layout/SearchableSetting'
import {
  getAutomaticUpdateModeDescription,
  getAutomaticUpdateModeLabel,
  getAutomaticUpdatesSettingCopy
} from './automatic-updates-copy'

const DESKTOP_UPDATE_MODES = ['off', 'notify'] as const

export function AutomaticUpdatesSetting(): React.JSX.Element {
  const t = useTranslate()
  const mode = useAppStore((state) =>
    resolveAutomaticUpdateMode(state.settings) === 'off' ? 'off' : 'notify'
  )
  const settingsLoaded = useAppStore((state) => state.settings !== null)
  const updateSettings = useAppStore((state) => state.updateSettingsOrThrow)
  const labelId = useId()
  const descriptionId = useId()
  const [saving, setSaving] = useState(false)
  const { title, description } = getAutomaticUpdatesSettingCopy(t)

  function selectMode(next: AutomaticUpdateMode): void {
    if (next === mode) {
      return
    }
    setSaving(true)
    void updateSettings(automaticUpdateSettingsForMode(next))
      .catch(() => {
        toast.error(t('settings.automaticUpdates.saveFailed', 'Could not save automatic updates.'))
      })
      .finally(() => setSaving(false))
  }

  const modeDescription = mode === 'off' ? getAutomaticUpdateModeDescription(mode, t) : description

  return (
    <SearchableSetting
      title={title}
      description={description}
      keywords={['update', 'automatic', 'behavior', 'disable', 'off', 'manual', 'check', 'install']}
    >
      <SettingsRow
        label={
          <Tooltip>
            <TooltipTrigger asChild>
              <span id={labelId}>{title}</span>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={4} className="max-w-xs">
              {modeDescription}
            </TooltipContent>
          </Tooltip>
        }
        control={
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="inline-flex">
                <SettingsSegmentedControl
                  value={mode}
                  onChange={selectMode}
                  ariaLabelledBy={labelId}
                  ariaDescribedBy={descriptionId}
                  size="sm"
                  options={DESKTOP_UPDATE_MODES.map((option) => ({
                    value: option,
                    label: getAutomaticUpdateModeLabel(option, t),
                    disabled: !settingsLoaded || saving
                  }))}
                />
              </span>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={4} className="max-w-xs">
              {modeDescription}
            </TooltipContent>
          </Tooltip>
        }
      />
      <span id={descriptionId} className="sr-only">
        {modeDescription}
      </span>
    </SearchableSetting>
  )
}
