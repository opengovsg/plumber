import posthog from 'posthog-js'

import appConfig from '@/config/app'
import { addEditorEventContext } from '@/helpers/editor-event-context'

declare global {
  interface Window {
    posthog?: typeof posthog
  }
}

const projectToken = appConfig.posthogProjectToken
const host = appConfig.posthogHost

export const isPostHogConfigured = projectToken && host

// Node test runs import this through Editor.tsx and have no window.
if (projectToken && host && typeof window !== 'undefined') {
  posthog.init(projectToken, {
    api_host: host,
    defaults: '2026-01-30',
    capture_exceptions: {
      capture_unhandled_errors: true,
      capture_unhandled_rejections: true,
      capture_console_errors: true,
    },
    session_recording: {
      sampleRate: 0.1,
    },
    before_send: addEditorEventContext,
  })
  // Confetti reads this global to attach the PostHog distinct id to survey responses.
  window.posthog = posthog
  // Older releases saved these with posthog.register, so browsers that ran them still send them on every event.
  posthog.unregister('is_ai_builder_flow')
  posthog.unregister('is_first_edit')
}

export default posthog
