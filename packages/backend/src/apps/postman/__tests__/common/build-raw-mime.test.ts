import { MAX_TOTAL_ATTACHMENT_SIZE_BYTES } from '@plumber/shared'
import { describe, expect, it } from 'vitest'

import {
  buildRawEmail,
  recipientHeaderBytes,
  withRecipients,
} from '../../common/build-raw-mime'
import { SES_MAX_EMAIL_SIZE_BYTES } from '../../common/constants'

const baseInput = {
  from: 'HR <hr@plumber.gov.sg>',
  to: 'alice@open.gov.sg',
  subject: 'Monthly report',
  html: '<p>Hello</p>',
  attachments: [{ fileName: 'report.pdf', data: new Uint8Array([1, 2, 3, 4]) }],
  headers: { 'X-Plumber-Transport': 'ses' },
}

const build = async (input: Parameters<typeof buildRawEmail>[0]) =>
  (await buildRawEmail(input)).toString('utf-8')

describe(buildRawEmail, () => {
  it('builds a multipart/mixed message with the html body and transport header', async () => {
    const raw = await build(baseInput)

    expect(raw).toContain('multipart/mixed')
    expect(raw).toContain('X-Plumber-Transport: ses')
    expect(raw).toContain('text/html')
  })

  it('includes each attachment as a part carrying its filename', async () => {
    const raw = await build({
      ...baseInput,
      attachments: [
        { fileName: 'report.pdf', data: new Uint8Array([1, 2, 3]) },
        { fileName: 'data.csv', data: new Uint8Array([65, 66, 67]) },
      ],
    })

    expect(raw).toMatch(/Content-Disposition: attachment/iu)
    expect(raw).toContain('report.pdf')
    expect(raw).toContain('data.csv')
  })

  it('sets From, To, Cc and Reply-To headers', async () => {
    const raw = await build({
      ...baseInput,
      from: 'HR <hr@plumber.gov.sg>',
      to: 'alice@open.gov.sg',
      cc: ['bob@open.gov.sg', 'carol@open.gov.sg'],
      replyTo: 'noreply@open.gov.sg',
    })

    expect(raw).toMatch(/^From: HR <hr@plumber\.gov\.sg>/mu)
    expect(raw).toMatch(/^To: alice@open\.gov\.sg/mu)
    expect(raw).toContain('bob@open.gov.sg')
    expect(raw).toContain('carol@open.gov.sg')
    expect(raw).toMatch(/^Reply-To: noreply@open\.gov\.sg/mu)
  })

  it('RFC 2047-encodes a non-ASCII subject instead of emitting raw UTF-8', async () => {
    const raw = await build({ ...baseInput, subject: '报告 — 月度' })

    expect(raw).toMatch(/Subject: =\?UTF-8\?/iu)
    expect(raw).not.toContain('报告 — 月度')
  })

  it('encodes a non-ASCII attachment filename rather than emitting it raw', async () => {
    const raw = await build({
      ...baseInput,
      attachments: [{ fileName: '报告.pdf', data: new Uint8Array([1, 2, 3]) }],
    })

    expect(raw).not.toContain('报告.pdf')
    // RFC 2231 encoded filename: `filename*=`, or the continuation `filename*0*=`.
    expect(raw.toLowerCase()).toMatch(/filename(\*\d+)?\*?=/u)
  })

  it('omits the To header when to is not provided', async () => {
    const raw = await build({ ...baseInput, to: undefined })

    expect(raw).not.toMatch(/^To:/mu)
  })

  it('sends a .eml attachment as a downloadable file, not an inline nested message', async () => {
    const raw = await build({
      ...baseInput,
      attachments: [
        { fileName: 'original.eml', data: new Uint8Array([1, 2, 3]) },
      ],
    })

    // nodemailer defaults message/* content types (which .eml resolves to)
    // to Content-Disposition: inline unless overridden — assert we override it.
    expect(raw).toContain('message/rfc822')
    expect(raw).toMatch(/Content-Disposition: attachment/iu)
    expect(raw).not.toMatch(/Content-Disposition: inline/iu)
  })
})

describe('withRecipients', () => {
  it('adds exactly the header bytes recipientHeaderBytes reports', async () => {
    const raw = await buildRawEmail({ ...baseInput, to: undefined })
    const to = Array.from(
      { length: 49 },
      (_, i) => `${'x'.repeat(60)}${i}@open.gov.sg`,
    )
    const cc = ['cc@open.gov.sg']

    const sent = withRecipients(raw, to, cc)

    expect(sent.byteLength - raw.byteLength).toBe(recipientHeaderBytes(to, cc))
  })

  it('prepends a To header without disturbing the rest of the message', async () => {
    const raw = await buildRawEmail({ ...baseInput, to: undefined })
    const withTo = withRecipients(raw, ['dave@open.gov.sg']).toString('utf-8')

    expect(withTo).toMatch(/^To: dave@open\.gov\.sg\r\n/u)
    expect(withTo).toContain('multipart/mixed')
    expect(withTo).toContain('report.pdf')
  })

  it('reuses the exact same body/attachments when adding different To headers', async () => {
    const shared = await buildRawEmail({ ...baseInput, to: undefined })

    const forAlice = withRecipients(shared, ['alice@open.gov.sg']).toString(
      'utf-8',
    )

    const forBob = withRecipients(shared, ['bob@open.gov.sg']).toString('utf-8')

    // Only the prepended To: line should differ between the two.
    expect(forAlice.replace(/^To:.*\r\n/u, '')).toStrictEqual(
      forBob.replace(/^To:.*\r\n/u, ''),
    )
    expect(forAlice).toMatch(/^To: alice@open\.gov\.sg\r\n/u)
    expect(forBob).toMatch(/^To: bob@open\.gov\.sg\r\n/u)
  })

  it('joins several recipients into one To header', async () => {
    const raw = await buildRawEmail({ ...baseInput, to: undefined })
    const withTo = withRecipients(raw, [
      'alice@open.gov.sg',
      'bob@open.gov.sg',
    ]).toString('utf-8')

    expect(withTo).toMatch(/^To: alice@open\.gov\.sg, bob@open\.gov\.sg\r\n/u)
  })

  it('adds a Cc header after To when CCs are given', async () => {
    const raw = await buildRawEmail({ ...baseInput, to: undefined })
    const withHeaders = withRecipients(
      raw,
      ['alice@open.gov.sg'],
      ['bob@open.gov.sg', 'carol@open.gov.sg'],
    ).toString('utf-8')

    expect(withHeaders).toMatch(
      /^To: alice@open\.gov\.sg\r\nCc: bob@open\.gov\.sg, carol@open\.gov\.sg\r\n/u,
    )
  })

  it('folds 50-address To and Cc headers so no line exceeds SES limits', async () => {
    const to = Array.from(
      { length: 50 },
      (_, i) => `recipient-number-${i}@some-agency.gov.sg`,
    )
    const cc = Array.from(
      { length: 49 },
      (_, i) => `cc-${i}@some-agency.gov.sg`,
    )
    const raw = await buildRawEmail({ ...baseInput, to: undefined })
    const withHeaders = withRecipients(raw, to, cc).toString('utf-8')

    // RFC 5322's hard limit, below SES's 1,000.
    for (const line of withHeaders.split('\r\n')) {
      expect(line.length).toBeLessThanOrEqual(998)
    }
    for (const [name, addresses] of [
      ['To', to],
      ['Cc', cc],
    ] as const) {
      const header = withHeaders.match(
        new RegExp(`^${name}:.*?\\r\\n(?! )`, 'msu'),
      )![0]
      for (const line of header.split('\r\n').slice(0, -1)) {
        expect(line.length).toBeLessThanOrEqual(78)
      }
      // Unfolding (dropping each CRLF before a space) must restore every address.
      expect(header.replace(/\r\n(?= )/gu, '')).toEqual(
        `${name}: ${addresses.join(', ')}\r\n`,
      )
    }
  })
})

describe('attachment and email size limits', () => {
  // Guards that an email at the attachment limit never fails the email size limit.
  it('fits the maximum attachment total in an email under the SES size limit', async () => {
    const half = MAX_TOTAL_ATTACHMENT_SIZE_BYTES / 2

    const raw = await buildRawEmail({
      ...baseInput,
      to: undefined,
      html: `<p>${'a'.repeat(100 * 1024)}</p>`,
      attachments: [
        { fileName: 'a.pdf', data: new Uint8Array(half) },
        { fileName: 'b.pdf', data: new Uint8Array(half) },
      ],
    })

    expect(raw.byteLength).toBeLessThan(SES_MAX_EMAIL_SIZE_BYTES)
  })
})
