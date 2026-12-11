import type { SystemModelMessage } from 'ai'

import { SUPPORT_FORM_URL_PLACEHOLDER } from '@/helpers/ai/build-support-form-url'
import { buildSystemPrompt } from '@/helpers/build-system-prompt'

import { CACHE_CONTROL_PROVIDER_OPTIONS } from './cache-breakpoints'
import { buildEstablishedConnectionReminder } from './helpers'
import type { EstablishedFormConnection } from './helpers'

// IMPORTANT: must not vary by chat, or chats stop sharing the system prompt cache.
const SUPPORT_FORM_URL_INSTRUCTION = `When you link the support form, write ${SUPPORT_FORM_URL_PLACEHOLDER} exactly as the URL. The server replaces it with this chat's link.`

interface BuildChatSystemMessagesOptions {
  basePrompt: string
  restrictedApps: string[]
  establishedFormConnection: EstablishedFormConnection | null
}

/**
 * Splits the system prompt at the cache checkpoint.
 *
 * The first message is shared by every chat with the same permissions, so Bedrock reuses its cache across chats.
 */
export const buildChatSystemMessages = ({
  basePrompt,
  restrictedApps,
  establishedFormConnection,
}: BuildChatSystemMessagesOptions): SystemModelMessage[] => {
  const connectionReminder = buildEstablishedConnectionReminder(
    establishedFormConnection,
  ).trim()

  return [
    {
      role: 'system',
      content: `${buildSystemPrompt(basePrompt, restrictedApps)}\n\n${SUPPORT_FORM_URL_INSTRUCTION}`,
      providerOptions: CACHE_CONTROL_PROVIDER_OPTIONS,
    },
    ...(connectionReminder
      ? [{ role: 'system' as const, content: connectionReminder }]
      : []),
  ]
}
