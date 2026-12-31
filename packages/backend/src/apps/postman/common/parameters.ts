import { MAX_TOTAL_ATTACHMENT_SIZE_MB } from '@plumber/shared'
import type { IField } from '@plumber/types'
import { uniq } from 'lodash'
import { z } from 'zod'

import appConfig from '@/config/app'
import { BadUserInputError } from '@/errors/graphql-errors'
import { emailSchema } from '@/helpers/email-schema'
import { parseS3Id } from '@/helpers/s3'

import {
  MAX_EMAIL_ATTACHMENT_COUNT,
  POSTMAN_SUPPORTED_ATTACHMENTS_GUIDE_URL,
} from './constants'

// A variable placeholder or S3 ID. S3 caps object keys at 1024 bytes.
const MAX_ATTACHMENT_VALUE_LENGTH = 2048
const ATTACHMENTS_LIMIT_MESSAGE = `You can attach at most ${MAX_EMAIL_ATTACHMENT_COUNT} files.`

const isValidMailbox = (email: string): boolean =>
  emailSchema.safeParse(email).success

export const SEND_MODE_KEY = 'sendMode'

export const sendModeSchema = z.enum(['combined', 'individual'])

export type SendMode = z.infer<typeof sendModeSchema>

export const DEFAULT_SEND_MODE: SendMode = 'combined'

// Kill switch for combined mode. Served false, combined steps send one email
// per recipient. The frontend mirrors it in helpers/postman-send-mode.ts.
export const COMBINED_SEND_FLAG = 'ses_combined_send_enabled'

const recipientStringToArray = (value: string) => {
  const recipientArray = value
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e?.length > 0)

  // dedupe the array
  return uniq(recipientArray)
}

const validateEmails = (value: string, ctx: z.RefinementCtx, msg: string) => {
  const recipients = recipientStringToArray(value)

  if (recipients.some((recipient) => !isValidMailbox(recipient))) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: msg,
    })
  }

  return recipients
}

export const transactionalEmailFields: IField[] = [
  {
    label: 'Email subject',
    key: 'subject',
    type: 'string' as const,
    required: true,
    variables: true,
  },
  {
    label: 'Body',
    key: 'body',
    type: 'rich-text' as const,
    required: true,
    variables: true,
    variableTypes: [
      'text',
      'array',
      'tile_row_id',
      'approval',
      'ai_response',
      'table',
    ],
    supportTableDisplay: true,
    previewType: 'email' as const,
  },
  {
    label: 'Recipient email(s)',
    key: 'destinationEmail',
    type: 'string' as const,
    required: true,
    variables: true,
    tabs: {
      key: SEND_MODE_KEY,
      value: DEFAULT_SEND_MODE,
      options: [
        {
          label: 'One email to all',
          value: 'combined' satisfies SendMode,
          description:
            'Sent as one email with everyone in To/CC. Large lists are split into emails of up to 50 addresses. CC recipients receive every email.',
        },
        {
          label: 'Individual email to each recipient',
          value: 'individual' satisfies SendMode,
          description:
            'Sent as separate emails, one per recipient. No one sees who else received it.\nCC recipients will receive a copy of the email for each main recipient.',
        },
      ],
    },
  },
  {
    label: 'CC recipient email(s)',
    key: 'destinationEmailCc',
    type: 'string' as const,
    required: false,
    description: 'Enter the email addresses to CC, separated by commas.',
    tooltipText:
      'Blacklisted CC recipients are skipped and listed in the step result. The email is still sent to everyone else.',
    variables: true,
  },
  {
    label: 'Sender name',
    key: 'senderName',
    type: 'string' as const,
    required: true,
    description: 'For e.g., HR department.',
    variables: true,
  },
  {
    label: 'Reply-To email',
    key: 'replyTo',
    type: 'string' as const,
    required: true,
    description: 'Only one email address is allowed.',
    variables: true,
    defaultsToFlowOwnerEmail: true,
    placeholder: 'Type an email address',
  },
  {
    label: 'Attachments',
    key: 'attachments',
    description: `Check supported file types [here](${POSTMAN_SUPPORTED_ATTACHMENTS_GUIDE_URL}).\nPlease note that the total size of all attachments cannot exceed ${MAX_TOTAL_ATTACHMENT_SIZE_MB}MB.`, // TODO: update the guide on the supported file types
    type: 'attachment' as const,
    required: false,
    variables: true,
    variableTypes: ['file'],
    maxFiles: MAX_EMAIL_ATTACHMENT_COUNT,
  },
]

export const transactionalEmailSchema = z.object({
  // Steps created before this field existed carry `individual`, injected by the
  // step transformer. Only steps saved without the key fall through to the
  // default, which is the behaviour new steps get.
  [SEND_MODE_KEY]: sendModeSchema.default(DEFAULT_SEND_MODE),
  subject: z
    .string()
    .min(1, { message: 'Empty subject' })
    .trim()
    // Collapse whitespace so newlines (which can't appear in a header) become
    // spaces — keeps the subject single-line and avoids header injection.
    .transform((value) => value.replaceAll(/\s+/g, ' ').trim()),
  body: z
    .string()
    .min(1, { message: 'Empty body' })
    // for backward-compatibility with content produced by the old editor
    .transform((v) => v.replaceAll('\n', '<br>')),
  destinationEmail: z
    .string()
    .transform((value, ctx) =>
      validateEmails(value, ctx, 'Invalid recipient emails'),
    ),
  destinationEmailCc: z
    .string()
    .transform((value, ctx) => validateEmails(value, ctx, 'Invalid CC emails'))
    /**
     * NOTE: Postman limits a maximum of 50 recipients (including primary recipient and CC recipients)
     * Currently, Plumber sends emails to the main recipient individually,
     * hence a limit of 49 CC recipients is enforced.
     */
    .refine((value) => value.length <= 49, {
      message: 'The total number of CC recipient emails must not exceed 49',
    })
    .optional(),
  replyTo: z.preprocess(
    (value) => {
      if (typeof value !== 'string') {
        return value
      }

      return value.trim() === '' ? undefined : value.trim()
    },
    z
      .string()
      .refine((value) => isValidMailbox(value), {
        message: 'Invalid reply to email',
      })
      .optional(),
  ),
  senderName: z
    .string()
    .min(1, { message: 'Empty sender name' })
    .trim()
    // Collapse whitespace so newlines (which can't appear in an email header)
    // become spaces — prevents header injection (e.g. "Foo\r\nBcc: evil@x.com").
    // Display-name specials like commas/angle brackets are preserved; they're
    // RFC 5322-quoted when the From address is built (see formatFromAddress).
    .transform((value) => value.replaceAll(/\s+/g, ' ').trim())
    // NOTE: we trim the sender name so that long sender names do not cause the email to fail.
    // Postman limits the sender name to 255 characters.
    // the API sends "{senderName} <info@plumber.gov.sg>" so it needs to be included in the calculation.
    .transform((value) =>
      value.substring(0, 255 - ` <${appConfig.postman.fromAddress}>`.length),
    ),
  attachments: z
    .array(z.string())
    .max(MAX_EMAIL_ATTACHMENT_COUNT, ATTACHMENTS_LIMIT_MESSAGE)
    .transform((array, context) => {
      const result: string[] = []

      for (const value of array) {
        // Account for optional attachment fields with no response.
        if (!value) {
          continue
        }

        if (!parseS3Id(value)) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            message: `${value} is not a S3 ID.`,
          })

          return z.NEVER
        }

        result.push(value)
      }

      // Repeats add nothing to the email but would each be downloaded.
      return uniq(result)
    }),
})

const transactionalEmailStepParametersSchema = z
  .object({
    attachments: z
      .array(
        z.string().max(MAX_ATTACHMENT_VALUE_LENGTH, 'Invalid attachment.'),
        { error: 'Attachments must be a list.' },
      )
      .max(MAX_EMAIL_ATTACHMENT_COUNT, ATTACHMENTS_LIMIT_MESSAGE)
      .nullish(),
  })
  .passthrough()

type ReplyToState = 'set' | 'blank' | 'absent'

// IMPORTANT: never throws, because stored parameters can have any shape.
const replyToStateSchema = z
  .object({ replyTo: z.string().optional().catch(undefined) })
  .catch({})
  .transform(({ replyTo }): ReplyToState => {
    if (replyTo === undefined) {
      return 'absent'
    }

    return replyTo.trim() === '' ? 'blank' : 'set'
  })

export const validateTransactionalEmailStepParameters = (
  parameters: unknown,
  previousParameters?: unknown,
): void => {
  const result = transactionalEmailStepParametersSchema.safeParse(parameters)

  if (!result.success) {
    throw new BadUserInputError(result.error.issues[0].message)
  }

  const replyTo = replyToStateSchema.parse(parameters)
  const previousReplyTo = replyToStateSchema.parse(previousParameters)

  // Older steps saved a blank Reply-To. They still save unchanged, and send
  // to the pipe owner.
  const clearsReplyTo =
    replyTo !== 'set' &&
    (previousReplyTo === 'set' ||
      (replyTo === 'blank' && previousReplyTo !== 'blank'))

  if (clearsReplyTo) {
    throw new BadUserInputError('Reply-To email cannot be empty.')
  }
}
