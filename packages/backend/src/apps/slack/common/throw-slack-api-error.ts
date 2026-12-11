import type { StepErrorKind } from '@plumber/types'
import { z } from 'zod'

import StepError from '@/errors/step'

interface SlackErrorGroup {
  codes: string[]
  kind: StepErrorKind
  name: (code: string) => string
  solution: string
}

const UNKNOWN_ERROR_GROUP: SlackErrorGroup = {
  codes: [],
  kind: 'internal',
  name: (code) => `Slack request failed (${code})`,
  solution:
    'Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
}

const invalidConnectionName = (code: string) =>
  `Slack connection is no longer valid (${code})`

const SLACK_ERROR_GROUPS: SlackErrorGroup[] = [
  {
    // Slack sends this when no token was sent, which means Plumber saved incomplete auth data.
    ...UNKNOWN_ERROR_GROUP,
    codes: ['not_authed'],
  },
  {
    codes: ['account_inactive'],
    kind: 'config',
    name: invalidConnectionName,
    solution:
      'Your Slack account or workspace may be deactivated. Connect an active Slack account, then select it in this step.',
  },
  {
    codes: [
      'invalid_auth',
      'token_revoked',
      'token_expired',
      'team_access_not_granted',
    ],
    kind: 'config',
    name: invalidConnectionName,
    solution: 'Reconnect your Slack account, then try again.',
  },
  {
    codes: [
      'channel_not_found',
      'not_in_channel',
      'is_archived',
      'restricted_action',
      'no_permission',
    ],
    kind: 'config',
    name: (code) => `Slack denied access to the channel (${code})`,
    solution:
      'Check that the channel exists and is not archived, and that your Slack account can post in it.',
  },
  {
    codes: ['msg_too_long', 'no_text'],
    kind: 'config',
    name: (code) => `Invalid Slack message (${code})`,
    solution:
      "Check that the message is not empty and within Slack's length limit. Error could also result from the variables used in the message.",
  },
  {
    codes: [
      'fatal_error',
      'internal_error',
      'service_unavailable',
      'request_timeout',
    ],
    kind: 'third-party',
    name: (code) => `Slack is temporarily unavailable (${code})`,
    solution: 'Try again later.',
  },
]

const slackErrorResponseSchema = z.object({ error: z.string() })

/**
 * Slack reports API failures as HTTP 200 with `ok: false`, so the error code is the only signal.
 */
// oxlint-disable-next-line func-style -- TypeScript only narrows after a never-returning call to a declared function
export function throwSlackApiError(responseData: unknown): never {
  const code =
    slackErrorResponseSchema.safeParse(responseData).data?.error ??
    'unknown_error'

  const group =
    SLACK_ERROR_GROUPS.find(({ codes }) => codes.includes(code)) ??
    UNKNOWN_ERROR_GROUP

  throw new StepError({
    name: group.name(code),
    solution: group.solution,
    kind: group.kind,
  })
}
