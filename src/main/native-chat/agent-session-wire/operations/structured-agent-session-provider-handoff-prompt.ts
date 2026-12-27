import type { AgentJournalMessageItem } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  agentSessionSendCarriesStoppedHistory,
  messageWords
} from '../../../../shared/agent-session/lifecycle/stopping/agent-session-stopped-history'

/** Prepends handoff context to the outgoing prompt without altering the persisted journal item. */
export function withProviderHandoffContext(
  body: AgentJournalMessageItem,
  handoffText: string
): AgentJournalMessageItem {
  if (!handoffText) {
    return body
  }
  if (agentSessionSendCarriesStoppedHistory(body)) {
    return {
      ...body,
      blocks: [{ type: 'text', text: [handoffText, messageWords(body)].join('\n\n') }]
    }
  }
  return {
    ...body,
    blocks: [{ type: 'text', text: handoffText }, ...body.blocks]
  }
}
