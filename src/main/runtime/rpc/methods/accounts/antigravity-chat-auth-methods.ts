import { defineMethod } from '../../core'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import { AntigravityChatApiKeySaveParams } from '../../../../../shared/rpc-contract/accounts/antigravity-accounts-params'
import { AntigravityChatAuthConfigSchema } from '../../../../../shared/agent-accounts/antigravity/antigravity-chat-auth-config'
import { readAgySignInInBackground } from './antigravity-chat-backend'
import {
  lastAntigravityAgySignedOut,
  onAntigravityChatApiKeyChanged,
  savedChatAuthUsesGeminiApiKey
} from '../../../../antigravity/antigravity-chat-route'
import { readyAntigravityHostAcpVersion } from '../../../../antigravity/antigravity-host-acp'
import { antigravityChatSignIn } from '../../../../antigravity/antigravity-chat-account'
import { agentModelCatalogStore } from '../../../../native-chat/agent-model-catalog/agent-model-catalog-store'
import { resolveHostStructuredAgentLaunchEnvironment } from '../../../agent-session/launch/structured-agent-launch-support'
import {
  countStructuredAgentChats,
  stopStructuredAgentChats
} from '../../../agent-session/lifecycle/structured-agent-chat-stop'
import {
  readAntigravityChatAuthConfig,
  applyAntigravityChatAuthConfig
} from '../../../../antigravity/antigravity-chat-auth-settings'
import {
  clearAntigravityChatApiKey,
  readAntigravityChatApiKeyStatus,
  storeAntigravityChatApiKey
} from '../../../../antigravity/antigravity-chat-api-key'
import { detectAntigravityChatAuth } from '../../../../antigravity/antigravity-chat-auth-detect'

const stopLiveChats = () => stopStructuredAgentChats('antigravity', 'Antigravity')
const chatLaunchEnv = (runtime: OrcaRuntimeService) => () =>
  resolveHostStructuredAgentLaunchEnvironment('antigravity', runtime.requireStore().getSettings())
const apiKeyStatus = (runtime: OrcaRuntimeService) =>
  readAntigravityChatApiKeyStatus(chatLaunchEnv(runtime))

function detectChatAuth(runtime: OrcaRuntimeService) {
  // One environment read serves the key check and the ADC lookup; cached up to 10s after startup.
  const env = chatLaunchEnv(runtime)()
  return detectAntigravityChatAuth({
    config: () => readAntigravityChatAuthConfig(runtime.requireStore()),
    launchEnv: () => env,
    apiKeyStatus: () => readAntigravityChatApiKeyStatus(() => env),
    liveChats: () => countStructuredAgentChats('antigravity'),
    agyVersion: readyAntigravityHostAcpVersion,
    agySignedOut: lastAntigravityAgySignedOut
  })
}

async function applyApiKeyChange(
  runtime: OrcaRuntimeService,
  mutate: () => Promise<void>
): Promise<ReturnType<typeof apiKeyStatus>> {
  await mutate()
  onAntigravityChatApiKeyChanged()
  agentModelCatalogStore.clearAgentUnavailable('antigravity', 'notSignedIn')
  antigravityChatSignIn.set({ ...antigravityChatSignIn.get().value })
  if (savedChatAuthUsesGeminiApiKey(runtime.requireStore().getSettings().antigravityChatAuth)) {
    await stopLiveChats().catch((e: unknown) =>
      console.warn('[antigravity] chats kept old key:', e)
    )
  }
  return apiKeyStatus(runtime)
}

export const ANTIGRAVITY_CHAT_AUTH_METHODS = [
  defineMethod({
    name: 'accounts.antigravityChatAuthGet',
    permission: 'accounts-admin',
    params: null,
    handler: (_, ctx) => readAntigravityChatAuthConfig(ctx.runtime.requireStore())
  }),
  defineMethod({
    name: 'accounts.antigravityChatAuthApply',
    permission: 'accounts-admin',
    params: AntigravityChatAuthConfigSchema,
    handler: (config, ctx) =>
      applyAntigravityChatAuthConfig(ctx.runtime.requireStore(), config, stopLiveChats)
  }),
  defineMethod({
    name: 'accounts.antigravityChatApiKeyStatus',
    permission: 'accounts-admin',
    params: null,
    handler: (_, ctx) => apiKeyStatus(ctx.runtime)
  }),
  defineMethod({
    name: 'accounts.antigravityChatAuthDetect',
    permission: 'accounts-admin',
    params: null,
    handler: (_, ctx) => {
      readAgySignInInBackground(ctx.runtime)
      return detectChatAuth(ctx.runtime)
    }
  }),
  defineMethod({
    name: 'accounts.antigravityChatApiKeySave',
    permission: 'accounts-admin',
    params: AntigravityChatApiKeySaveParams,
    handler: ({ apiKey }, ctx) =>
      applyApiKeyChange(ctx.runtime, () => storeAntigravityChatApiKey(apiKey))
  }),
  defineMethod({
    name: 'accounts.antigravityChatApiKeyClear',
    permission: 'accounts-admin',
    params: null,
    handler: (_, ctx) => applyApiKeyChange(ctx.runtime, clearAntigravityChatApiKey)
  })
] as const
