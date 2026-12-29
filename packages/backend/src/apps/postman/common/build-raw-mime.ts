import MailComposer from 'nodemailer/lib/mail-composer'

export interface RawEmailInput {
  /** RFC 5322 From address, e.g. `Display Name <addr@domain>`. */
  from: string
  /**
   * Omit `to` and `cc` to build a recipient-agnostic message that can be
   * shared across sends — combine with `withRecipients` to add the headers
   * per send without rebuilding the whole message.
   */
  to?: string
  cc?: string[]
  replyTo?: string
  subject: string
  /** HTML body — caller is responsible for sanitising it. */
  html: string
  attachments: { fileName: string; data: Uint8Array }[]
  /** Extra top-level headers, e.g. `{ 'X-Plumber-Transport': 'ses' }`. */
  headers?: Record<string, string>
}

/**
 * Build a complete RFC 5322 (raw MIME) message for an email with attachments,
 * suitable for SES `SendEmailCommand` with `Content.Raw`.
 *
 * Uses nodemailer's MailComposer purely as a message builder (not its SES
 * transport), so the existing SES client, configuration set, metrics and
 * suppression checks around the send call are preserved. MailComposer handles
 * the encoding details we'd otherwise get wrong by hand: RFC 2047 encoded-words
 * for non-ASCII subjects/filenames, base64 line wrapping, and MIME boundaries.
 */
export const buildRawEmail = (input: RawEmailInput): Promise<Buffer> => {
  const composer = new MailComposer({
    from: input.from,
    ...(input.to && { to: input.to }),
    ...(input.cc?.length && { cc: input.cc }),
    ...(input.replyTo && { replyTo: input.replyTo }),
    subject: input.subject,
    html: input.html,
    attachments: input.attachments.map((attachment) => ({
      filename: attachment.fileName,
      content: Buffer.from(attachment.data),
      // Force a real download. Without this, nodemailer defaults
      // Content-Disposition to 'inline' for any content type it detects as
      // message/* (e.g. .eml -> message/rfc822), which makes mail clients
      // render the attachment as a nested email instead of a downloadable
      // file. None of our attachments are ever inline/cid-embedded images.
      contentDisposition: 'attachment' as const,
    })),
    ...(input.headers && { headers: input.headers }),
  })

  return new Promise((resolve, reject) => {
    composer.compile().build((err, message) => {
      if (err) {
        reject(err)

        return
      }

      resolve(message)
    })
  })
}

// RFC 5322's recommended limit, excluding the CRLF.
const MAX_HEADER_LINE_LENGTH = 78

/**
 * Cheaply add `To:` and `Cc:` headers to a message built without them, so the
 * expensive part of building a message (base64-encoding attachments) can
 * happen once and be reused per send.
 *
 * Safe because the header block isn't terminated until the first blank line,
 * and `buildRawEmail` never emits one before the first real header.
 */
export function withRecipients(
  rawMessage: Buffer,
  to: string[],
  cc: string[] = [],
): Buffer {
  return Buffer.concat([
    Buffer.from(recipientHeaders(to, cc), 'utf-8'),
    rawMessage,
  ])
}

/** Size of the headers withRecipients adds, for the email size check. */
export function recipientHeaderBytes(to: string[], cc: string[] = []): number {
  return Buffer.byteLength(recipientHeaders(to, cc), 'utf-8')
}

function recipientHeaders(to: string[], cc: string[]): string {
  const toHeader = foldAddressHeader('To', to)
  const ccHeader = cc.length ? foldAddressHeader('Cc', cc) : ''

  return `${toHeader}${ccHeader}`
}

/**
 * IMPORTANT: SES rejects raw messages with a line over 1,000 characters, which
 * 50 addresses on one line exceed. The header is folded between addresses.
 */
function foldAddressHeader(name: string, addresses: string[]): string {
  const lines: string[] = []
  let line = `${name}:`
  addresses.forEach((address, i) => {
    const token = i < addresses.length - 1 ? `${address},` : address

    if (i > 0 && line.length + 1 + token.length > MAX_HEADER_LINE_LENGTH) {
      lines.push(line)
      line = ''
    }

    line += ` ${token}`
  })
  lines.push(line)

  return `${lines.join('\r\n')}\r\n`
}
