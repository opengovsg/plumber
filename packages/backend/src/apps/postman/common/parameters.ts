import { MAX_TOTAL_ATTACHMENT_SIZE_MB } from '@plumber/shared'
import { IField } from '@plumber/types'
import { uniq } from 'lodash'
import { z } from 'zod'

import appConfig from '@/config/app'
import { BadUserInputError } from '@/errors/graphql-errors'
import { parseS3Id } from '@/helpers/s3'

import {
  MAX_EMAIL_ATTACHMENT_COUNT,
  POSTMAN_SUPPORTED_ATTACHMENTS_GUIDE_URL,
} from './constants'

// Keep the RFC 5321 mailbox length cap. Skip the 64-char local-part cap so
// plus-tagged routing addresses still parse.
const MAX_MAILBOX_LENGTH = 254

// A variable placeholder or S3 ID. S3 caps object keys at 1024 bytes.
const MAX_ATTACHMENT_VALUE_LENGTH = 2048
const ATTACHMENTS_LIMIT_MESSAGE = `You can attach at most ${MAX_EMAIL_ATTACHMENT_COUNT} files.`

// zod's default email pattern, with the local part widened to the character
// set email-validator (our previous library) allowed. The other built-in
// zod email patterns allow that same set, but drop the TLD requirement.
export const MAILBOX_PATTERN =
  /^(?!\.)(?!.*\.\.)([A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]*)[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]@([A-Za-z0-9][A-Za-z0-9-]*\.)+[A-Za-z]{2,}$/
const mailboxSchema = z
  .email({ pattern: MAILBOX_PATTERN })
  .max(MAX_MAILBOX_LENGTH)

function isValidMailbox(email: string): boolean {
  return mailboxSchema.safeParse(email).success
}

function recipientStringToArray(value: string) {
  const recipientArray = value
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e?.length > 0)
  // dedupe the array
  return uniq(recipientArray)
}

function validateEmails(value: string, ctx: z.RefinementCtx, msg: string) {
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
    description:
      'Enter the email addresses of the main recipients, separated by commas.\nEach recipient will receive an individual email.',
    variables: true,
  },
  {
    label: 'CC recipient email(s)',
    key: 'destinationEmailCc',
    type: 'string' as const,
    required: false,
    description:
      'Enter the email addresses to CC, separated by commas.\nCC recipients will receive a copy of the email for each main recipient.',
    tooltipText:
      'CC recipient status is not tracked. Blacklisted CC recipients will be ignored, but the email will still be sent to other recipients.',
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
  subject: z
    .string()
    .min(1, { message: 'Empty subject' })
    .trim()
    // Collapse whitespace so newlines (which can't appear in a header) become
    // spaces — keeps the subject single-line and avoids header injection.
    .transform((value) => value.replace(/\s+/g, ' ').trim()),
  body: z
    .string()
    .min(1, { message: 'Empty body' })
    // for backward-compatibility with content produced by the old editor
    .transform((v) => v.replace(/\n/g, '<br>')),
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
    .transform((value) => value.replace(/\s+/g, ' ').trim())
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

function isBlankReplyTo(parameters: unknown): boolean {
  const replyTo = (parameters as { replyTo?: unknown } | undefined)?.replyTo
  return typeof replyTo === 'string' && replyTo.trim() === ''
}

export function validateTransactionalEmailStepParameters(
  parameters: unknown,
  previousParameters?: unknown,
): void {
  const result = transactionalEmailStepParametersSchema.safeParse(parameters)
  if (!result.success) {
    throw new BadUserInputError(result.error.issues[0].message)
  }
  // Older steps saved a blank Reply-To. They still save unchanged, and send
  // to the pipe owner.
  if (isBlankReplyTo(parameters) && !isBlankReplyTo(previousParameters)) {
    throw new BadUserInputError('Reply-To email cannot be empty.')
  }
}
