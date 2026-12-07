import axios, {
  AxiosError,
  AxiosHeaders,
  type InternalAxiosRequestConfig,
} from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { sendEmail } from '../send-email'

const mocks = vi.hoisted(() => ({
  logger: { error: vi.fn(), info: vi.fn() },
}))

vi.mock('../logger', () => ({ default: mocks.logger }))
vi.mock('../ses-email-helper', () => ({
  isSesEnabledForRecipient: vi.fn(async () => false),
  sendEmailViaSes: vi.fn(),
}))

const OTP = 'ABC123'
const EMAIL = {
  subject: 'Your sign-in code',
  body: `<p>Your OTP is ${OTP}</p>`,
  recipient: 'officer@example.gov.sg',
}

function makePostmanError(
  code: string,
  response?: { status: number; data: unknown },
): AxiosError {
  const config = {
    headers: new AxiosHeaders({ Authorization: 'Bearer postman-api-key' }),
    method: 'post',
    url: 'https://api.postman.gov.sg/v1/transactional/email/send',
    // axios replaces `data` with the serialised body before sending.
    data: JSON.stringify(EMAIL),
  } as InternalAxiosRequestConfig
  return new AxiosError(
    'Request failed',
    code,
    config,
    {},
    response && {
      ...response,
      statusText: '',
      headers: {},
      config,
    },
  )
}

function loggedText(): string {
  return JSON.stringify([
    mocks.logger.error.mock.calls,
    mocks.logger.info.mock.calls,
  ])
}

describe('sendEmail via Postman', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('logs only the status and Postman message on a 4xx', async () => {
    vi.spyOn(axios, 'post').mockRejectedValueOnce(
      makePostmanError(AxiosError.ERR_BAD_REQUEST, {
        status: 400,
        data: { message: 'Invalid recipient' },
      }),
    )

    await expect(sendEmail(EMAIL)).rejects.toThrow('Invalid recipient')

    expect(mocks.logger.error).toHaveBeenCalledWith(
      'Error sending email via Postman',
      {
        event: 'postman-email-failed',
        status: 400,
        errorCode: AxiosError.ERR_BAD_REQUEST,
        postmanMessage: 'Invalid recipient',
      },
    )
  })

  it.each([
    [
      'a 5xx',
      makePostmanError(AxiosError.ERR_BAD_RESPONSE, {
        status: 502,
        data: '<html>Bad gateway</html>',
      }),
    ],
    ['a timeout', makePostmanError('ETIMEDOUT')],
  ])('never logs the email on %s', async (_label, error) => {
    vi.spyOn(axios, 'post').mockRejectedValueOnce(error)

    await expect(sendEmail(EMAIL)).rejects.toThrow()

    const logged = loggedText()
    expect(logged).not.toContain(OTP)
    expect(logged).not.toContain(EMAIL.subject)
    expect(logged).not.toContain(EMAIL.recipient)
    expect(logged).not.toContain('postman-api-key')
  })

  it('logs only the recipient for a blacklisted recipient', async () => {
    vi.spyOn(axios, 'post').mockRejectedValueOnce(
      makePostmanError(AxiosError.ERR_BAD_REQUEST, {
        status: 400,
        data: { message: 'Recipient is blacklisted' },
      }),
    )

    await expect(sendEmail(EMAIL)).rejects.toThrow('Your email may be blocked.')

    expect(mocks.logger.info).toHaveBeenCalledWith('Blacklisted email', {
      email: EMAIL.recipient,
    })
    const logged = loggedText()
    expect(logged).not.toContain(OTP)
    expect(logged).not.toContain(EMAIL.subject)
    expect(logged).not.toContain('postman-api-key')
  })
})
