import { defineFixture } from '../../../component-fixtures/component-fixture'
import { useAppStore } from '@/store/index'
import { LOCAL_SETTINGS_HOST_SCOPE } from '../host-scope/settings-host-scope'
import { getChatBehaviorEntriesByKey } from './chat-behavior-search'
import { NativeChatHostSettingSwitch } from './NativeChatHostSettingSwitch'

function AgentSwitchingRow(): React.JSX.Element | null {
  const settings = useAppStore((state) => state.settings)
  const entry = getChatBehaviorEntriesByKey().agentSwitching
  return settings ? (
    <NativeChatHostSettingSwitch
      settings={settings}
      hostScope={LOCAL_SETTINGS_HOST_SCOPE}
      settingKey="nativeChatAgentSwitching"
      label={entry.title}
      description={entry.description}
      ariaLabel={entry.title}
      updateFailedMessage={() => ''}
      unsupportedMessage={() => ''}
    />
  ) : null
}

export const agentSwitchingOn = defineFixture({ width: 720, render: () => <AgentSwitchingRow /> })

export const agentSwitchingOff = defineFixture({
  width: 720,
  setup: () =>
    useAppStore.setState((state) => ({
      settings: state.settings && { ...state.settings, nativeChatAgentSwitching: false }
    })),
  render: () => <AgentSwitchingRow />
})
