import { useTranslate } from '@/i18n/use-translate'
import type { GlobalSettings } from '../../../../../shared/settings/global-settings-types'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { NativeChatHostSettingSwitch } from './NativeChatHostSettingSwitch'

/** The host that runs a chat continues it, so the switch reads and writes the host picked in Settings. */
export function NativeChatUsageLimitContinueSetting({
  settings,
  hostScope,
  label,
  description
}: {
  settings: GlobalSettings
  hostScope: SettingsHostScope
  label: string
  description: string
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <NativeChatHostSettingSwitch
      settings={settings}
      hostScope={hostScope}
      settingKey="nativeChatAutoContinueAfterUsageLimit"
      label={label}
      description={description}
      ariaLabel={t(
        'components.settings.nativeChat.usageLimitContinueToggleLabel',
        'Toggle continuing chats when a usage limit resets'
      )}
      updateFailedMessage={(host) =>
        t(
          'components.settings.nativeChat.usageLimitContinueUpdateFailed',
          "Couldn't update the setting on {{host}}.",
          { host }
        )
      }
      unsupportedMessage={(host) =>
        t(
          'components.settings.nativeChat.usageLimitContinueUnsupported',
          'Update Orca on {{host}} to change this setting there.',
          { host }
        )
      }
    />
  )
}
