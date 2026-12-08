import type { AgentType } from '../../../../../../src/shared/agent-status/contracts/agent-status-types'
import type { StructuredSessionOptionPick } from '../../../../../../src/shared/agent-session/options/structured-agent-session-options'
import type { RpcClient } from '../../../../transport/rpc/rpc-client-contract'
import { nativeChatSessionOptionsWrite } from './mobile-native-chat-options-operations'

export function persistMobileStructuredOptionPicks(args: {
  client: RpcClient | null
  agent: AgentType
  picks: readonly StructuredSessionOptionPick[]
  sessionId: string | null
}): Promise<void> {
  const { agent, client, picks } = args
  const sessionId = args.sessionId?.trim()
  if (!client || !sessionId || picks.length === 0) {
    return Promise.resolve()
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the RPC catalog narrows the agent and option shapes carried by the composer.
  const params = {
    type: 'apply-picks',
    agent,
    picks: [...picks],
    sessionId
  } as Parameters<typeof nativeChatSessionOptionsWrite.request>[1]
  return nativeChatSessionOptionsWrite
    .request(client, params)
    .then(() => undefined)
    .catch(() => undefined)
}
