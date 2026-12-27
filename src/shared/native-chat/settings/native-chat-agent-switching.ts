import { resolveHostOwnedSetting } from '../../settings/host-owned-settings'

export type NativeChatAgentSwitchingSettings = {
  /** Picking another agent in a chat's model picker switches the chat to it; absent means on. Host-owned. */
  nativeChatAgentSwitching?: boolean
}

/** "Switch agents in chat": on unless this host's profile turned it off. */
export function nativeChatAgentSwitchingEnabled(
  settings: Readonly<Record<string, unknown>> | null | undefined
): boolean {
  return resolveHostOwnedSetting(settings ?? {}, 'nativeChatAgentSwitching')
}
