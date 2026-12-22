/**
 * Feature flags
 */
export const AI_BUILDER_FEATURE_FLAG = 'ai-builder'

/**
 * Gates first-time logins for domains we need to temporarily turn away. The
 * string variation is the user-facing message, and the domain is chosen by an
 * LD targeting rule on the context key (the email). Blocking another domain or
 * changing the message therefore needs no deploy.
 */
export const BLOCK_NEW_LOGINS_FLAG = 'block-new-logins'

/**
 * Turns off Check step during a database incident without a deploy.
 */
export const BLOCK_CHECK_STEP_FLAG = 'block-check-step'

/**
 * Marks power users. Must match the frontend's `useIsPlumPro` hook.
 */
export const PLUMPRO_FEATURE_FLAG = 'plumpro'

/**
 * Routes custom-api jobs to their own queue. Turning it off rolls back to the main queue without a deploy.
 * TODO: Retire this flag in LaunchDarkly after the custom-api queue rollout.
 */
export const USE_CUSTOM_API_QUEUE_FLAG = 'use-queue-custom-api'

/**
 * App flags regex
 */
export const APP_FLAG_REGEX = /^app_.*$/

/** Server keys the chat route can connect. Add a key when a new connector ships. */
export const GITBOOK_MCP_SERVER = 'gitbook' as const
export const MCP_SERVER_NAMES = [GITBOOK_MCP_SERVER] as const

export type McpServerName = (typeof MCP_SERVER_NAMES)[number]

/**
 * Feature flag fallbacks
 */
export const AI_BUILDER_FEATURE_FLAG_FALLBACK = {
  enabled: false,
  config: {
    chatPromptName: 'chat',
    chatSummaryPromptName: 'chat-summary',
    version: 'production',
    disabledMcpServers: [] as McpServerName[],
  },
}
