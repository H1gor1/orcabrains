import type { AgentSessionAccountHome } from '../../../shared/agent-session/lifecycle/accounts/agent-session-account-home'
import { ANTIGRAVITY_TRANSCRIPT_IMPORT } from '../../antigravity/antigravity-transcript-import'

/** Returns `true` when the transcript exists, `false` when missing, or `undefined` on timeout. */
export async function findAgySwitchTranscript(
  home: AgentSessionAccountHome,
  env: NodeJS.ProcessEnv,
  nativeId: string,
  bound: <T>(p: Promise<T>) => Promise<T | undefined>
): Promise<boolean | undefined> {
  const store = ANTIGRAVITY_TRANSCRIPT_IMPORT.conversationStore({
    accountHome: home,
    launchEnv: env
  })
  if (!store) {
    return false
  }
  const transcript = await bound(
    ANTIGRAVITY_TRANSCRIPT_IMPORT.findTranscript({
      providerSessionId: nativeId,
      store,
      launchEnv: env,
      workspaceCwd: ''
    })
  )
  return transcript === undefined ? undefined : Boolean(transcript)
}
