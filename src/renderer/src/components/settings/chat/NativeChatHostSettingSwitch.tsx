import { useAppStore } from '@/store'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import { SettingsSwitchRow } from '../form-controls/SettingsFormControls'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { useHostSetting, useSettingsHostLabel } from '../host-scope/use-host-setting'

type HostBooleanChatSettingKey =
  | 'nativeChatAutoContinueAfterUsageLimit'
  | 'nativeChatAgentSwitching'

/** A chat switch the host acts on, so it reads and writes the host picked in Settings. */
export function NativeChatHostSettingSwitch({
  settings,
  hostScope,
  settingKey,
  label,
  description,
  ariaLabel,
  updateFailedMessage,
  unsupportedMessage
}: {
  settings: GlobalSettings
  hostScope: SettingsHostScope
  settingKey: HostBooleanChatSettingKey
  label: string
  description: string
  ariaLabel: string
  updateFailedMessage: (host: string) => string
  unsupportedMessage: (host: string) => string
}): React.JSX.Element {
  const updateSettingsOrThrow = useAppStore((state) => state.updateSettingsOrThrow)
  const hostLabel = useSettingsHostLabel(hostScope.target)
  const { setting, update } = useHostSetting({
    owner: hostScope.target,
    settingKey,
    localSettings: settings,
    // The throwing variant, so a failed local save shows the toast instead of only logging.
    updateLocalSettings: updateSettingsOrThrow,
    updateFailedMessage: updateFailedMessage(hostLabel)
  })
  const enabled = setting.state === 'ready' && setting.value
  return (
    <SettingsSwitchRow
      label={label}
      description={setting.state === 'unsupported' ? unsupportedMessage(hostLabel) : description}
      checked={enabled}
      // A paired web client learns its host's value after load; until then it has none to show.
      disabled={
        setting.state !== 'ready' ||
        !hostScope.available ||
        (hostScope.target.kind === 'local' && settings[settingKey] === undefined)
      }
      ariaLabel={ariaLabel}
      onChange={() => void update(!enabled)}
    />
  )
}
