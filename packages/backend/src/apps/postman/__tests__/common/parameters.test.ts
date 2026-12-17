import { assert, beforeEach, describe, expect, it } from 'vitest'

import { BadUserInputError } from '@/errors/graphql-errors'

import { MAX_EMAIL_ATTACHMENT_COUNT } from '../../common/constants'
import {
  transactionalEmailSchema,
  validateTransactionalEmailStepParameters,
} from '../../common/parameters'

const generateEmails = (length: number) =>
  Array.from({ length }, (_, i) => `user${i + 1}@example.com`).join(',')

// Stacked plus tags push the local part past the 64-character limit that
// email-validator enforced.
const longLocalPart = `deploy-env+${'a'.repeat(30)}+${'b'.repeat(30)}+main`
const longLocalPartEmail = `${longLocalPart}@example.com`

describe('postman transactional email schema zod validation', () => {
  let validPayload: Record<string, unknown>

  beforeEach(() => {
    validPayload = {
      destinationEmail: 'recipient@example.com ',
      subject: ' asd',
      body: '<p>hello</p><p>hihi</p>',
      replyTo: 'replyto@example.com',
      senderName: 'sender name',
      attachments: [],
    }
  })

  it('should validate a single valid email', () => {
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === true) // using assert here for type assertion
    expect(result.data.destinationEmail).toStrictEqual([
      'recipient@example.com',
    ])
    expect(result.data.subject).toStrictEqual('asd')
    expect(result.data.body).toStrictEqual('<p>hello</p><p>hihi</p>')
    expect(result.data.replyTo).toStrictEqual('replyto@example.com')
    expect(result.data.senderName).toStrictEqual('sender name')
  })

  it('should validate multiple valid emails', () => {
    validPayload.destinationEmail =
      'recipient@example.com, recipient2@example.com,recipient3@example.com'
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === true) // using assert here for type assertion
    expect(result.data.destinationEmail).toStrictEqual([
      'recipient@example.com',
      'recipient2@example.com',
      'recipient3@example.com',
    ])
  })

  it('should validate empty email strings or strings with only whitespaces', () => {
    validPayload.destinationEmail = '   '
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === true) // using assert here for type assertion
    expect(result.data.destinationEmail).toStrictEqual([])

    validPayload.destinationEmail = ''
    const result2 = transactionalEmailSchema.safeParse(validPayload)
    assert(result2.success === true) // using assert here for type assertion
    expect(result2.data.destinationEmail).toStrictEqual([])
  })

  it('should allow for empty values', () => {
    validPayload.destinationEmail =
      'recipient@example.com,,recipient3@example.com'
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === true) // using assert here for type assertion
    expect(result.data.destinationEmail).toStrictEqual([
      'recipient@example.com',
      'recipient3@example.com',
    ])

    validPayload.destinationEmail = 'recipient@example.com,,'
    const result2 = transactionalEmailSchema.safeParse(validPayload)
    assert(result2.success === true) // using assert here for type assertion
    expect(result2.data.destinationEmail).toStrictEqual([
      'recipient@example.com',
    ])
  })

  it('should fail if any of the email string is invalid', () => {
    validPayload.destinationEmail = 'recipient,,recipient3@example.com'
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === false)
    expect(result.error?.issues[0].message).toStrictEqual(
      'Invalid recipient emails',
    )
  })

  it('accepts plus-tagged addresses whose local part exceeds 64 characters', () => {
    expect(longLocalPart.length).toBeGreaterThan(64)
    validPayload.destinationEmail = longLocalPartEmail
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === true)
    expect(result.data.destinationEmail).toStrictEqual([longLocalPartEmail])
  })

  it('accepts a mailbox of exactly 254 characters', () => {
    const mailbox = `${'a'.repeat(242)}@example.com`
    expect(mailbox).toHaveLength(254)
    validPayload.destinationEmail = mailbox
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === true)
    expect(result.data.destinationEmail).toStrictEqual([mailbox])
  })

  it('rejects a mailbox longer than 254 characters', () => {
    validPayload.destinationEmail = `${'a'.repeat(243)}@example.com`
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === false)
    expect(result.error?.issues[0].message).toStrictEqual(
      'Invalid recipient emails',
    )
  })

  it('still rejects addresses without a TLD', () => {
    validPayload.destinationEmail = 'user@localhost'
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === false)
    expect(result.error?.issues[0].message).toStrictEqual(
      'Invalid recipient emails',
    )
  })

  it('accepts local parts with RFC 5322 atext specials that email-validator allowed', () => {
    // zod's default z.email() local part is narrower than email-validator's; see MAILBOX_PATTERN.
    const atextSpecialsEmail = "user!#$%&'*+/=?^_`{|}~name@example.com"
    validPayload.destinationEmail = atextSpecialsEmail
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === true)
    expect(result.data.destinationEmail).toStrictEqual([atextSpecialsEmail])
  })

  it('accepts a long plus-tagged reply-to address', () => {
    validPayload.replyTo = longLocalPartEmail
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === true)
    expect(result.data.replyTo).toStrictEqual(longLocalPartEmail)
  })

  it('should fail if email string is not defined', () => {
    validPayload.destinationEmail = undefined
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === false)
    expect(result.error?.issues[0].message).toStrictEqual(
      'Invalid input: expected string, received undefined',
    )
  })

  it('should fail if empty subject', () => {
    validPayload.subject = ''
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === false)
    expect(result.error?.issues[0].message).toStrictEqual('Empty subject')
  })

  it('should fail if empty body', () => {
    validPayload.body = ''
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === false)
    expect(result.error?.issues[0].message).toStrictEqual('Empty body')
  })

  it('should fail if reply to string is invalid type', () => {
    validPayload.replyTo = 123
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === false)
    expect(result.error?.issues[0].message).toStrictEqual(
      'Invalid input: expected string, received number',
    )
  })

  it('should pass if reply to string is empty', () => {
    validPayload.replyTo = ''
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === true)
  })

  it('should fail if reply to string is invalid', () => {
    validPayload.replyTo = 'xyz'
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === false)
    expect(result.error?.issues[0].message).toStrictEqual(
      'Invalid reply to email',
    )
  })

  it('should fail if empty sender name', () => {
    validPayload.senderName = ''
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === false)
    expect(result.error?.issues[0].message).toStrictEqual('Empty sender name')
  })

  it('preserves display-name specials in the sender name', () => {
    // Display-name specials (angle brackets, commas, etc.) are no longer
    // stripped at the schema layer — the From address is RFC 5322-quoted when
    // sent via SES (see formatFromAddress in ses-email-helper), and the Postman
    // API handles its own encoding.
    validPayload.senderName = 'Foo <x@y.com>'
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === true)
    expect(result.data.senderName).toStrictEqual('Foo <x@y.com>')
  })

  it('collapses whitespace (incl. newlines) in the sender name', () => {
    // Newlines can't appear in an email header; collapsing them to spaces
    // prevents header injection (e.g. a smuggled "Bcc:" line).
    validPayload.senderName = 'Foo\r\nBcc: evil@example.com'
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === true)
    expect(result.data.senderName).toStrictEqual('Foo Bcc: evil@example.com')
  })

  it('collapses whitespace (incl. newlines) in the subject', () => {
    validPayload.subject = 'Hello\r\n\tworld   again'
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === true)
    expect(result.data.subject).toStrictEqual('Hello world again')
  })

  it('should work with legacy body value', () => {
    validPayload.body = 'hello\nhihi'
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === true)
    expect(result.data.body).toBe('hello<br>hihi')
  })

  it('should validate and lowercase multiple valid CC emails', () => {
    validPayload.destinationEmailCc =
      'recipientCc@example.com, recipientCc2@example.com,recipientCc3@example.com'
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === true) // using assert here for type assertion
    expect(result.data.destinationEmailCc).toStrictEqual([
      'recipientcc@example.com',
      'recipientcc2@example.com',
      'recipientcc3@example.com',
    ])
  })

  it('should dedupe repeated multiple valid CC emails', () => {
    validPayload.destinationEmailCc =
      'recipientCc@example.com, recipientCc2@example.com,recipientCc@example.com'
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === true) // using assert here for type assertion
    expect(result.data.destinationEmailCc).toStrictEqual([
      'recipientcc@example.com',
      'recipientcc2@example.com',
    ])
  })

  const invalidCcRecipients: string[][] = [
    ['invalid-cc-recipient'],
    ['invalid-cc-recipient2', 'valid@email.com'],
  ]

  it.each(invalidCcRecipients)(
    'should fail if invalid CC recipient',
    (...ccRecipients: string[]) => {
      validPayload.destinationEmailCc = ccRecipients.join(',')
      const result = transactionalEmailSchema.safeParse(validPayload)
      assert(result.success === false)
      expect(result.error?.issues[0].message).toStrictEqual('Invalid CC emails')
    },
  )

  it.each([
    { recipient: 10, cc: 50 },
    { recipient: 41, cc: 51 },
    { recipient: 50, cc: 52 },
    { recipient: 1, cc: 50 },
  ])(
    'should fail if total number of emails in Recipient email(s) and CC recipient email(s) exceeds 50',
    ({ recipient, cc }) => {
      validPayload.destinationEmail = generateEmails(recipient)
      validPayload.destinationEmailCc = generateEmails(cc)
      const result = transactionalEmailSchema.safeParse(validPayload)
      assert(result.success === false)
      expect(result.error?.issues[0].message).toStrictEqual(
        'The total number of CC recipient emails must not exceed 49',
      )
    },
  )

  it('should trim long reply to email', () => {
    validPayload.senderName = 'a'.repeat(256)
    const validLength = 255 - ' <info@plumber.gov.sg>'.length
    const result = transactionalEmailSchema.safeParse(validPayload)
    assert(result.success === true)
    expect(result.data.senderName).toStrictEqual('a'.repeat(validLength))
  })

  describe('sendMode', () => {
    it('defaults to combined when the key is absent', () => {
      const result = transactionalEmailSchema.safeParse(validPayload)
      assert(result.success === true)
      expect(result.data.sendMode).toEqual('combined')
    })

    it.each(['combined', 'individual'])('accepts %s', (sendMode) => {
      validPayload.sendMode = sendMode
      const result = transactionalEmailSchema.safeParse(validPayload)
      assert(result.success === true)
      expect(result.data.sendMode).toEqual(sendMode)
    })

    it('rejects an unknown value', () => {
      validPayload.sendMode = 'bcc'
      const result = transactionalEmailSchema.safeParse(validPayload)
      expect(result.success).toBe(false)
    })
  })
})

describe('postman transactional email attachments limit', () => {
  const s3Id = 's3:my-bucket:abcd/file.pdf'

  it('accepts the maximum number of attachments at runtime', () => {
    const result = transactionalEmailSchema.shape.attachments.safeParse(
      Array(MAX_EMAIL_ATTACHMENT_COUNT).fill(s3Id),
    )

    expect(result.success).toBe(true)
  })

  it('removes repeated attachments and empty values at runtime', () => {
    const result = transactionalEmailSchema.shape.attachments.safeParse([
      s3Id,
      '',
      s3Id,
    ])

    assert(result.success === true)
    expect(result.data).toStrictEqual([s3Id])
  })

  it('rejects more than the maximum number of attachments at runtime', () => {
    const result = transactionalEmailSchema.shape.attachments.safeParse(
      Array(MAX_EMAIL_ATTACHMENT_COUNT + 1).fill(s3Id),
    )

    assert(result.success === false)
    expect(result.error.issues[0].message).toStrictEqual(
      `You can attach at most ${MAX_EMAIL_ATTACHMENT_COUNT} files.`,
    )
  })

  it.each([
    { attachments: undefined },
    { attachments: null },
    { attachments: [] },
    {
      attachments: Array(MAX_EMAIL_ATTACHMENT_COUNT).fill(
        '{{step.abc.fields.def}}',
      ),
    },
  ])('allows saving attachments: $attachments', (parameters) => {
    expect(() =>
      validateTransactionalEmailStepParameters({ subject: 'x', ...parameters }),
    ).not.toThrow()
  })

  it.each([
    { attachments: Array(MAX_EMAIL_ATTACHMENT_COUNT + 1).fill(s3Id) },
    { attachments: Array(100_000).fill(s3Id) },
    { attachments: 's3:my-bucket:abcd/file.pdf' },
    { attachments: [{ id: s3Id }] },
    { attachments: ['a'.repeat(2049)] },
  ])('rejects saving invalid attachments', (parameters) => {
    expect(() => validateTransactionalEmailStepParameters(parameters)).toThrow(
      BadUserInputError,
    )
  })
})
