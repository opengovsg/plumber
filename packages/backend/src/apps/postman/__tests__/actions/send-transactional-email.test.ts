import { TooManyRequestsException } from '@aws-sdk/client-sesv2'
import type { IGlobalVariable, IUser } from '@plumber/types'
import type { AxiosError } from 'axios'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import HttpError from '@/errors/http'
import PartialStepError from '@/errors/partial-error'
import RetriableError from '@/errors/retriable-error'
import StepError from '@/errors/step'
import logger from '@/helpers/logger'
import { makeHttpError } from '@/test/make-http-error'

import sendTransactionalEmail from '../../actions/send-transactional-email'

const mocks = vi.hoisted(() => ({
  getObjectFromS3Id: vi.fn(),
  getDefaultReplyTo: vi.fn(() => 'replyTo@open.gov.sg'),
  filterAttachments: vi.fn(
    (): {
      attachmentFiles: { fileName: string; data: Uint8Array }[]
      invalidAttachments: string[]
      submissionId: string | null
      limitExceeded?: 'attachmentCount' | 'totalSize' | null
    } => ({
      attachmentFiles: [],
      invalidAttachments: [],
      submissionId: null,
    }),
  ),
  sendBlacklistEmail: vi.fn(),
  sendInvalidAttachmentsEmail: vi.fn(),
  createInvalidAttachmentsMessage: vi.fn(() => 'test invalid attachment body'),
  getLdFlagValue: vi.fn(async (_flag: string, _email: string | null) => false),
  sesSend: vi.fn(async () => ({})),
  getSuppressedEmails: vi.fn(async () => [] as string[]),
  recipientHeaderBytes: vi.fn<(to: string[], cc?: string[]) => number>(),
}))

// Encoding a 30MB HTML body is slow enough to time out on CI runners.
const { TEST_SES_MAX_EMAIL_SIZE_BYTES } = vi.hoisted(() => ({
  TEST_SES_MAX_EMAIL_SIZE_BYTES: 256 * 1024,
}))

vi.mock('../../common/build-raw-mime', async () => {
  const actual = await vi.importActual<
    typeof import('../../common/build-raw-mime')
  >('../../common/build-raw-mime')
  mocks.recipientHeaderBytes.mockImplementation(actual.recipientHeaderBytes)

  return { ...actual, recipientHeaderBytes: mocks.recipientHeaderBytes }
})

vi.mock('../../common/constants', async () => {
  const actual = await vi.importActual<typeof import('../../common/constants')>(
    '../../common/constants',
  )

  return {
    ...actual,
    SES_MAX_EMAIL_SIZE_BYTES: TEST_SES_MAX_EMAIL_SIZE_BYTES,
  }
})

vi.mock('@/helpers/launch-darkly', () => ({
  getLdFlagValue: mocks.getLdFlagValue,
}))

vi.mock('@/helpers/ses-email-helper', async () => {
  const actual = await vi.importActual<
    typeof import('@/helpers/ses-email-helper')
  >('@/helpers/ses-email-helper')

  return {
    ...actual,
    getSesClient: () => ({ send: mocks.sesSend }),
  }
})

vi.mock('@/helpers/s3', async () => {
  // No reason to mock other things like parseS3Id
  const actual =
    await vi.importActual<typeof import('@/helpers/s3')>('@/helpers/s3')

  return {
    ...actual,
    getObjectFromS3Id: mocks.getObjectFromS3Id,
  }
})

vi.mock('../../common/parameters-helper', () => ({
  getDefaultReplyTo: mocks.getDefaultReplyTo,
  filterAttachments: mocks.filterAttachments,
}))

vi.mock('../../common/send-blacklist-email', () => ({
  sendBlacklistEmail: mocks.sendBlacklistEmail,
  createRequestBlacklistFormLink: vi.fn(),
}))

vi.mock('../../common/send-invalid-attachments-email', () => ({
  sendInvalidAttachmentsEmail: mocks.sendInvalidAttachmentsEmail,
  createInvalidAttachmentsMessage: mocks.createInvalidAttachmentsMessage,
}))

vi.mock('@/models/email-suppression-entry', () => ({
  default: {
    getSuppressedEmails: mocks.getSuppressedEmails,
  },
}))

vi.mock('@/helpers/metrics', () => ({
  incrementMetric: vi.fn(),
}))

describe('send transactional email', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    $ = {
      setActionItem: vi.fn(),
      http: {
        post: vi.fn().mockResolvedValue({
          data: {
            params: {
              body: 'test body',
              subject: 'test subject',
              from: 'jack',
              reply_to: 'replyTo@open.gov.sg',
            },
          },
        }),
      },
      step: {
        parameters: {
          destinationEmail: 'test@ogp.gov.sg',
          subject: 'test subject',
          body: 'test body',
          senderName: 'jack',
          attachments: [
            's3:my-bucket:abcd/file 1.txt',
            's3:my-bucket:wxyz/file-2.png',
          ],
          // Mirrors what the v1 → v2 step transformer injects into steps that
          // predate the send-mode toggle. Combined mode is tested separately.
          sendMode: 'individual',
        },
        position: 2,
      },
      app: {
        name: 'Email by Postman',
      },
      flow: {
        id: '123',
        name: 'Test Flow',
      },
      execution: {
        testRun: false,
      },
      user: {
        email: 'tester@open.gov.sg',
      },
      getLastExecutionStep: vi.fn(),
    } as unknown as IGlobalVariable

    mocks.getObjectFromS3Id
      .mockResolvedValueOnce({
        name: 'file 1.txt',
        data: '0000',
      })
      .mockResolvedValueOnce({
        name: 'file-2.png',
        data: '1111',
      })

    mocks.getLdFlagValue.mockResolvedValue(false)
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it("invokes Postman's API to send transactional email", async () => {
    await expect(sendTransactionalEmail.run!($)).to.resolves.not.toThrow()
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
        sendMode: 'individual',
        status: ['ACCEPTED'],
        recipient: ['test@ogp.gov.sg'],
        subject: 'test subject',
        body: 'test body',
        from: 'jack',
        reply_to: 'replyTo@open.gov.sg',
      },
    })
  })

  it.each([
    { parameter: 'body', value: '', stepErrorName: 'Empty body' },
    { parameter: 'subject', value: '', stepErrorName: 'Empty subject' },
    {
      parameter: 'destinationEmail',
      value: 'not-an-email',
      stepErrorName: 'Invalid recipient emails',
    },
    {
      parameter: 'destinationEmailCc',
      value: 'not-an-email',
      stepErrorName: 'Invalid CC emails',
    },
  ])(
    'should throw a config step error for invalid $parameter',
    async ({ parameter, value, stepErrorName }) => {
      $.step.parameters[parameter] = value
      const run = sendTransactionalEmail.run!($)
      await expect(run).rejects.toThrow(stepErrorName)
      await expect(run).rejects.toMatchObject({ kind: 'config' })
    },
  )

  it.each([
    {
      postmanResponseData: {
        code: 'invalid_template',
        message: 'Recipient email is blacklisted',
      },
      errorStatusCode: 400,
      errorStatusText: 'Bad Request',
      stepErrorName: 'Blacklisted recipient email',
    },
    {
      postmanResponseData: {
        code: 'invalid_template',
        message:
          'One or more attachments may be an unsupported file type. Please check the attached files.',
      },
      errorStatusCode: 400,
      errorStatusText: 'Bad Request',
      stepErrorName: 'Password-protected attachment(s)',
    },
  ])(
    'should throw step error for different postman errors',
    async ({
      postmanResponseData,
      errorStatusCode,
      errorStatusText,
      stepErrorName,
    }) => {
      // simulate postman error
      const error = {
        response: {
          data: postmanResponseData,
          status: errorStatusCode,
          statusText: errorStatusText,
        },
      } as AxiosError

      const httpError = new HttpError(error)
      $.http.post = vi.fn().mockRejectedValueOnce(httpError)
      const run = sendTransactionalEmail.run!($)
      await expect(run).rejects.toThrow(stepErrorName)
      await expect(run).rejects.toMatchObject({ kind: 'config' })
    },
  )

  it.each([
    {
      postmanResponseData: {
        code: 'invalid_template',
        message: 'Unknown error message',
      },
      errorStatusCode: 400,
      errorStatusText: 'Bad Request',
    },
    {
      postmanResponseData: {
        code: 'unauthenticated',
        message: 'test',
      },
      errorStatusCode: 401,
      errorStatusText: 'Unauthenticated',
    },
  ])(
    'should throw back raw http error for unknown errors',
    async ({ postmanResponseData, errorStatusCode, errorStatusText }) => {
      // simulate "uncaught" postman error on our end
      const errorUnknown = {
        response: {
          data: postmanResponseData,
          status: errorStatusCode,
          statusText: errorStatusText,
        },
      } as AxiosError

      const httpError = new HttpError(errorUnknown)
      $.http.post = vi.fn().mockRejectedValueOnce(httpError)
      const run = sendTransactionalEmail.run!($)
      await expect(run).rejects.toThrow(postmanResponseData.code)
      await expect(run).rejects.toMatchObject({ kind: 'internal' })
    },
  )

  it('should return a list of status and recipients', async () => {
    const recipients = ['recipient1@open.gov.sg', 'recipient2@open.gov.sg']
    $.step.parameters.destinationEmail = recipients.join(',')
    await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
        sendMode: 'individual',
        status: ['ACCEPTED', 'ACCEPTED'],
        recipient: recipients,
        subject: 'test subject',
        body: 'test body',
        from: 'jack',
        reply_to: 'replyTo@open.gov.sg',
      },
    })
  })

  it('should send to CC recipients', async () => {
    const recipients = ['recipient1@open.gov.sg', 'recipient2@open.gov.sg']
    const ccRecipients = ['cc1@open.gov.sg', 'cc2@open.gov.sg']
    $.step.parameters.destinationEmail = recipients.join(',')
    $.step.parameters.destinationEmailCc = ccRecipients.join(',')
    await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
        sendMode: 'individual',
        status: ['ACCEPTED', 'ACCEPTED'],
        recipient: recipients,
        subject: 'test subject',
        body: 'test body',
        cc: ccRecipients,
        from: 'jack',
        reply_to: 'replyTo@open.gov.sg',
      },
    })
  })

  it('should throw partial step error if one succeeds while the rest are blacklists', async () => {
    const recipients = ['recipient1@open.gov.sg', 'recipient2@open.gov.sg']
    $.step.parameters.destinationEmail = recipients.join(',')
    $.http.post = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          params: {
            body: 'test body',
            subject: 'test subject',
            from: 'jack',
            reply_to: 'replyTo@open.gov.sg',
          },
        },
      })
      .mockRejectedValueOnce(
        makeHttpError({
          data: {
            code: 'invalid_template',
            message: 'Recipient email is blacklisted',
          },
          status: 400,
          statusText: 'Bad Request',
        }),
      )
    const run = sendTransactionalEmail.run!($)
    await expect(run).rejects.toThrow(PartialStepError)
    await expect(run).rejects.toMatchObject({ kind: 'config' })
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
        sendMode: 'individual',
        status: ['ACCEPTED', 'BLACKLISTED'],
        recipient: recipients,
        subject: 'test subject',
        body: 'test body',
        from: 'jack',
        reply_to: 'replyTo@open.gov.sg',
      },
    })
    expect(mocks.sendBlacklistEmail).toHaveBeenCalledWith({
      flowName: $.flow.name,
      flowId: $.flow.id,
      userEmail: $.user!.email,
      executionId: $.execution.id,
      blacklistedRecipients: [recipients[1]],
    })
  })

  it('should fail as long as rate limit error is thrown', async () => {
    const recipients = [
      'recipient1@open.gov.sg',
      'recipient2@open.gov.sg',
      'recipient3@open.gov.sg',
    ]

    $.step.parameters.destinationEmail = recipients.join(',')
    $.http.post = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          params: {
            body: 'test body',
            subject: 'test subject',
            from: 'jack',
            reply_to: 'replyTo@open.gov.sg',
          },
        },
      })
      .mockRejectedValueOnce(
        makeHttpError({
          data: {
            code: 'invalid_template',
            message: 'Recipient email is blacklisted',
          },
          status: 400,
          statusText: 'Bad Request',
        }),
      )
      .mockRejectedValueOnce(
        makeHttpError({
          data: {
            code: 'rate_limit',
            message: 'Too many requests. Please try again later.',
          },
          status: 429,
          statusText: 'Too Many Requests',
        }),
      )

    await expect(sendTransactionalEmail.run!($)).rejects.toThrow(RetriableError)
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
        sendMode: 'individual',
        status: ['ACCEPTED', 'BLACKLISTED', 'RATE-LIMITED'],
        recipient: recipients,
        subject: 'test subject',
        body: 'test body',
        from: 'jack',
        reply_to: 'replyTo@open.gov.sg',
      },
    })

    expect(mocks.sendBlacklistEmail).toHaveBeenCalledWith({
      flowName: $.flow.name,
      flowId: $.flow.id,
      userEmail: $.user!.email,
      executionId: $.execution.id,
      blacklistedRecipients: [recipients[1]],
    })
  })

  it('should retry on 500, 502, 504, 520, 524', async () => {
    const recipients = [
      'recipient1@open.gov.sg',
      'recipient2@open.gov.sg',
      'recipient3@open.gov.sg',
      'recipient4@open.gov.sg',
      'recipient5@open.gov.sg',
    ]

    $.step.parameters.destinationEmail = recipients.join(',')
    $.http.post = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          params: {
            body: 'test body',
            subject: 'test subject',
            from: 'jack',
            reply_to: 'replyTo@open.gov.sg',
          },
        },
      })
      .mockRejectedValueOnce(
        makeHttpError({
          data: '<html>cloudflare error</html>',
          status: 500,
          statusText: 'Too Many Requests',
        }),
      )
      .mockRejectedValueOnce(
        makeHttpError({
          data: '<html>cloudflare error</html>',
          status: 502,
          statusText: 'Too Many Requests',
        }),
      )
      .mockRejectedValueOnce(
        makeHttpError({
          data: '<html>cloudflare error</html>',
          status: 520,
          statusText: 'Web server is returning an unknown error',
        }),
      )
      .mockRejectedValueOnce(
        makeHttpError({
          data: '<html>cloudflare error</html>',
          status: 524,
          statusText: 'A timeout occurred',
        }),
      )

    await expect(sendTransactionalEmail.run!($)).rejects.toThrow(RetriableError)
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
        sendMode: 'individual',
        status: [
          'ACCEPTED',
          'INTERMITTENT-ERROR',
          'INTERMITTENT-ERROR',
          'INTERMITTENT-ERROR',
          'INTERMITTENT-ERROR',
        ],
        recipient: recipients,
        subject: 'test subject',
        body: 'test body',
        from: 'jack',
        reply_to: 'replyTo@open.gov.sg',
      },
    })
  })

  it('should retry on socket hang up', async () => {
    const recipients = ['recipient1@open.gov.sg', 'recipient2@open.gov.sg']
    $.step.parameters.destinationEmail = recipients.join(',')
    $.http.post = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          params: {
            body: 'test body',
            subject: 'test subject',
            from: 'jack',
            reply_to: 'replyTo@open.gov.sg',
          },
        },
      })
      .mockRejectedValueOnce(
        makeHttpError({
          data: 'socket hang up',
          status: 400,
          statusText: 'socket hang up',
        }),
      )
    await expect(sendTransactionalEmail.run!($)).rejects.toThrow(RetriableError)
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
        sendMode: 'individual',
        status: ['ACCEPTED', 'ERROR'],
        recipient: recipients,
        subject: 'test subject',
        body: 'test body',
        from: 'jack',
        reply_to: 'replyTo@open.gov.sg',
      },
    })
  })

  it('should only retry to non-accepted emails', async () => {
    const recipients = [
      'recipient1@open.gov.sg',
      'recipient2@open.gov.sg',
      'recipient3@open.gov.sg',
      'recipient4@open.gov.sg',
    ]

    $.step.parameters.destinationEmail = recipients.join(',')
    $.getLastExecutionStep = vi.fn().mockResolvedValueOnce({
      status: 'success',
      errorDetails: 'error error',
      dataOut: {
        status: ['BLACKLISTED', 'ACCEPTED', 'RATE-LIMITED', 'ACCEPTED'],
        recipient: recipients,
      },
    })
    await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()
    expect($.http.post).toHaveBeenCalledTimes(2)
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
        sendMode: 'individual',
        status: ['ACCEPTED', 'ACCEPTED', 'ACCEPTED', 'ACCEPTED'],
        recipient: recipients,
        subject: 'test subject',
        body: 'test body',
        from: 'jack',
        reply_to: 'replyTo@open.gov.sg',
      },
    })
    expect(mocks.sendBlacklistEmail).not.toHaveBeenCalled()
  })

  it('should only retry to non-accepted emails', async () => {
    const recipients = [
      'recipient1@open.gov.sg',
      'recipient2@open.gov.sg',
      'recipient3@open.gov.sg',
      'recipient4@open.gov.sg',
      'recipient5@open.gov.sg',
    ]

    $.step.parameters.destinationEmail = recipients.join(',')
    $.getLastExecutionStep = vi.fn().mockResolvedValueOnce({
      status: 'success',
      errorDetails: 'error error',
      dataOut: {
        status: [
          'BLACKLISTED',
          'ACCEPTED',
          'INTERMITTENT-ERROR',
          'ERROR',
          'RATE-LIMITED',
        ],
        recipient: recipients,
      },
    })
    $.execution.testRun = false
    await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()
    expect($.http.post).toHaveBeenCalledTimes(4)
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
        sendMode: 'individual',
        status: ['ACCEPTED', 'ACCEPTED', 'ACCEPTED', 'ACCEPTED', 'ACCEPTED'],
        recipient: recipients,
        subject: 'test subject',
        body: 'test body',
        from: 'jack',
        reply_to: 'replyTo@open.gov.sg',
      },
    })
  })

  it('skips partial retry and sends only to the test runner in test runs', async () => {
    const recipients = [
      'recipient1@open.gov.sg',
      'recipient2@open.gov.sg',
      'recipient3@open.gov.sg',
      'recipient4@open.gov.sg',
      'recipient5@open.gov.sg',
    ]

    $.step.parameters.destinationEmail = recipients.join(',')
    $.getLastExecutionStep = vi.fn().mockResolvedValueOnce({
      status: 'success',
      errorDetails: 'error error',
      dataOut: {
        status: [
          'BLACKLISTED',
          'ACCEPTED',
          'INTERMITTENT-ERROR',
          'ERROR',
          'RATE-LIMITED',
        ],
        recipient: recipients,
      },
    })
    $.execution.testRun = true
    await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()
    expect($.http.post).toHaveBeenCalledOnce()
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
        sendMode: 'individual',
        status: ['ACCEPTED'],
        recipient: [$.user!.email],
        subject: 'test subject',
        body: 'test body',
        from: 'jack',
        reply_to: 'replyTo@open.gov.sg',
      },
    })
  })

  it('treats null attachments as no attachments', async () => {
    $.step.parameters.attachments = null

    await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()
    expect(mocks.filterAttachments).toHaveBeenCalledWith(
      expect.objectContaining({ attachmentsList: [] }),
    )
  })

  it('should filter out invalid attachments and send notification email', async () => {
    const recipients = ['recipient1@open.gov.sg', 'recipient2@open.gov.sg']
    $.step.parameters.destinationEmail = recipients.join(',')
    $.step.parameters.attachments = [
      's3:my-bucket:abcd/file 1.txt',
      's3:my-bucket:wxyz/file-2.svg',
    ]
    mocks.filterAttachments.mockResolvedValueOnce({
      attachmentFiles: [],
      invalidAttachments: ['file-2.svg'],
      submissionId: 'abc',
    })
    const run = sendTransactionalEmail.run!($)
    await expect(run).rejects.toThrow(PartialStepError)
    await expect(run).rejects.toMatchObject({ kind: 'config' })
    expect($.http.post).toHaveBeenCalledTimes(2)
    expect(mocks.sendInvalidAttachmentsEmail).toHaveBeenCalledWith({
      flowName: $.flow.name,
      flowId: $.flow.id,
      userEmail: $.user!.email,
      executionId: $.execution.id,
      submissionId: 'abc',
      invalidAttachments: ['file-2.svg'],
    })
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
        sendMode: 'individual',
        status: ['ACCEPTED', 'ACCEPTED'],
        recipient: recipients,
        subject: 'test subject',
        body: 'test body',
        from: 'jack',
        reply_to: 'replyTo@open.gov.sg',
      },
    })
  })

  describe('test-run recipient override', () => {
    it("redirects email to the test runner's address and drops CCs when testRun is true", async () => {
      $.step.parameters.destinationEmail = 'recipient@example.com'
      $.step.parameters.destinationEmailCc = 'cc@example.com'
      $.user!.email = 'me@example.com'
      $.execution.testRun = true

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()
      expect($.http.post).toHaveBeenCalledOnce()
      expect($.setActionItem).toHaveBeenCalledWith({
        raw: {
          sendMode: 'individual',
          status: ['ACCEPTED'],
          recipient: ['me@example.com'],
          subject: 'test subject',
          body: 'test body',
          from: 'jack',
          reply_to: 'replyTo@open.gov.sg',
        },
      })
    })

    it('does not override recipients on a normal (non-test) run', async () => {
      const recipients = ['recipient1@open.gov.sg', 'recipient2@open.gov.sg']
      const ccRecipients = ['cc1@open.gov.sg', 'cc2@open.gov.sg']
      $.step.parameters.destinationEmail = recipients.join(',')
      $.step.parameters.destinationEmailCc = ccRecipients.join(',')
      $.user!.email = 'me@example.com'
      $.execution.testRun = false

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()
      expect($.setActionItem).toHaveBeenCalledWith({
        raw: {
          sendMode: 'individual',
          status: ['ACCEPTED', 'ACCEPTED'],
          recipient: recipients,
          subject: 'test subject',
          body: 'test body',
          cc: ccRecipients,
          from: 'jack',
          reply_to: 'replyTo@open.gov.sg',
        },
      })
    })

    it("collapses multiple configured recipients to the test runner's address in test mode", async () => {
      $.step.parameters.destinationEmail = 'a@x.com, b@x.com, c@x.com'
      $.step.parameters.destinationEmailCc = 'cc1@x.com, cc2@x.com'
      $.user!.email = 'me@example.com'
      $.execution.testRun = true

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()
      expect($.http.post).toHaveBeenCalledOnce()
      expect($.setActionItem).toHaveBeenCalledWith({
        raw: {
          sendMode: 'individual',
          status: ['ACCEPTED'],
          recipient: ['me@example.com'],
          subject: 'test subject',
          body: 'test body',
          from: 'jack',
          reply_to: 'replyTo@open.gov.sg',
        },
      })
    })

    it('sends to the configured recipients and CC when testRun is invoked with useConfiguredEmails: true', async () => {
      const recipients = ['recipient1@open.gov.sg', 'recipient2@open.gov.sg']
      const ccRecipients = ['cc1@open.gov.sg', 'cc2@open.gov.sg']
      $.step.parameters.destinationEmail = recipients.join(',')
      $.step.parameters.destinationEmailCc = ccRecipients.join(',')
      $.user!.email = 'me@example.com'
      $.execution.testRun = true

      await expect(
        sendTransactionalEmail.testRun!($, { useConfiguredEmails: true }),
      ).resolves.not.toThrow()
      expect($.setActionItem).toHaveBeenCalledWith({
        raw: {
          sendMode: 'individual',
          status: ['ACCEPTED', 'ACCEPTED'],
          recipient: recipients,
          subject: 'test subject',
          body: 'test body',
          cc: ccRecipients,
          from: 'jack',
          reply_to: 'replyTo@open.gov.sg',
        },
      })
    })

    it.each([
      {
        label: 'useConfiguredEmails: false',
        metadata: { useConfiguredEmails: false },
      },
      { label: 'undefined metadata', metadata: undefined },
      { label: 'empty object metadata', metadata: {} },
    ])(
      "redirects to the pipe owner's address and drops CCs when testRun is invoked with $label",
      async ({ metadata }) => {
        $.step.parameters.destinationEmail = 'recipient@example.com'
        $.step.parameters.destinationEmailCc = 'cc@example.com'
        $.user!.email = 'me@example.com'
        $.execution.testRun = true

        await expect(
          sendTransactionalEmail.testRun!($, metadata),
        ).resolves.not.toThrow()
        expect($.http.post).toHaveBeenCalledOnce()
        expect($.setActionItem).toHaveBeenCalledWith({
          raw: {
            sendMode: 'individual',
            status: ['ACCEPTED'],
            recipient: ['me@example.com'],
            subject: 'test subject',
            body: 'test body',
            from: 'jack',
            reply_to: 'replyTo@open.gov.sg',
          },
        })
      },
    )

    it("redirects to the logged-in user's address instead of the pipe owner's", async () => {
      $.step.parameters.destinationEmail = 'recipient@example.com'
      $.step.parameters.destinationEmailCc = 'cc@example.com'
      $.user!.email = 'owner@example.com'
      $.loggedInUser = { email: 'collaborator@example.com' } as IUser
      $.execution.testRun = true

      await expect(
        sendTransactionalEmail.testRun!($, { useConfiguredEmails: false }),
      ).resolves.not.toThrow()
      expect($.http.post).toHaveBeenCalledOnce()
      expect($.setActionItem).toHaveBeenCalledWith({
        raw: {
          sendMode: 'individual',
          status: ['ACCEPTED'],
          recipient: ['collaborator@example.com'],
          subject: 'test subject',
          body: 'test body',
          from: 'jack',
          reply_to: 'replyTo@open.gov.sg',
        },
      })
    })
  })

  it('should send two emails if there are blacklisted recipients and invalid attachments', async () => {
    const recipients = ['recipient1@open.gov.sg', 'recipient2@open.gov.sg']
    $.step.parameters.destinationEmail = recipients.join(',')
    $.step.parameters.attachments = [
      's3:my-bucket:abcd/file 1.txt',
      's3:my-bucket:wxyz/file-2.svg',
    ]

    mocks.filterAttachments.mockResolvedValueOnce({
      attachmentFiles: [],
      invalidAttachments: ['file-2.svg'],
      submissionId: 'abc',
    })

    $.http.post = vi
      .fn()
      .mockResolvedValueOnce({
        data: {
          params: {
            body: 'test body',
            subject: 'test subject',
            from: 'jack',
            reply_to: 'replyTo@open.gov.sg',
          },
        },
      })
      .mockRejectedValueOnce(
        makeHttpError({
          data: {
            code: 'invalid_template',
            message: 'Recipient email is blacklisted',
          },
          status: 400,
          statusText: 'Bad Request',
        }),
      )

    const run = sendTransactionalEmail.run!($)
    await expect(run).rejects.toThrow(PartialStepError)
    await expect(run).rejects.toMatchObject({ kind: 'config' })
    expect($.http.post).toHaveBeenCalledTimes(2)
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
        sendMode: 'individual',
        status: ['ACCEPTED', 'BLACKLISTED'],
        recipient: recipients,
        subject: 'test subject',
        body: 'test body',
        from: 'jack',
        reply_to: 'replyTo@open.gov.sg',
      },
    })
    expect(mocks.sendBlacklistEmail).toHaveBeenCalledWith({
      flowName: $.flow.name,
      flowId: $.flow.id,
      userEmail: $.user!.email,
      executionId: $.execution.id,
      blacklistedRecipients: [recipients[1]],
    })
    expect(mocks.sendInvalidAttachmentsEmail).toHaveBeenCalledWith({
      flowName: $.flow.name,
      flowId: $.flow.id,
      userEmail: $.user!.email,
      executionId: $.execution.id,
      submissionId: 'abc',
      invalidAttachments: ['file-2.svg'],
    })
  })

  describe('SES routing via ses_enabled flag', () => {
    it('routes to SES when ses_enabled is true for all recipients', async () => {
      mocks.getLdFlagValue.mockResolvedValue(true)
      $.step.parameters.destinationEmail = 'a@open.gov.sg,b@open.gov.sg'
      $.step.parameters.attachments = []

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect($.http.post).not.toHaveBeenCalled()
      expect(mocks.sesSend).toHaveBeenCalledTimes(2)

      // Every SES-direct message carries the transport marker header.
      const [sentCommand] = mocks.sesSend.mock.calls[0] as unknown as [
        { input: { Content: { Simple: { Headers?: unknown[] } } } },
      ]

      expect(sentCommand.input.Content.Simple.Headers).toContainEqual({
        Name: 'X-Plumber-Transport',
        Value: 'ses',
      })
    })

    it('quotes a comma sender name for SES but keeps dataOut unquoted', async () => {
      mocks.getLdFlagValue.mockResolvedValue(true)
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      $.step.parameters.senderName = 'Acme, Inc'
      $.step.parameters.attachments = []

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      // SES gets the RFC 5322-quoted display name...
      const [sentCommand] = mocks.sesSend.mock.calls[0] as unknown as [
        { input: { FromEmailAddress: string } },
      ]

      expect(sentCommand.input.FromEmailAddress).toBe(
        '"Acme, Inc" <admin@example.gov.sg>',
      )

      // ...but dataOut shows the clean, unquoted form.
      expect($.setActionItem).toHaveBeenCalledWith({
        raw: expect.objectContaining({
          from: 'Acme, Inc <admin@example.gov.sg>',
        }),
      })
    })

    it('falls back to Postman when ses_enabled is false for any recipient', async () => {
      mocks.getLdFlagValue.mockImplementation(
        async (_flag: string, email: string | null) =>
          !!email?.endsWith('@open.gov.sg'),
      )
      $.step.parameters.destinationEmail = 'a@open.gov.sg,b@gmail.com'
      $.step.parameters.attachments = []

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(mocks.sesSend).not.toHaveBeenCalled()
      expect($.http.post).toHaveBeenCalledTimes(2)
    })

    it('falls back to Postman when attachments are present but ses_attachments_enabled is off', async () => {
      // ses_enabled is on for everyone, but the attachment kill-switch is off.
      mocks.getLdFlagValue.mockImplementation(
        async (flag: string) => flag === 'ses_enabled',
      )
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      mocks.filterAttachments.mockReturnValueOnce({
        attachmentFiles: [{ fileName: 'f.txt', data: new Uint8Array([0]) }],
        invalidAttachments: [],
        submissionId: null,
      })

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(mocks.sesSend).not.toHaveBeenCalled()
      expect($.http.post).toHaveBeenCalledOnce()
    })

    it('does not flip to SES when configured attachments are all filtered out', async () => {
      // ses_enabled on, ses_attachments_enabled off. Attachments are configured
      // (raw list non-empty) but filtering strips them all — the transport must
      // stay on Postman rather than flip to SES on the now-empty attachment list.
      mocks.getLdFlagValue.mockImplementation(
        async (flag: string) => flag === 'ses_enabled',
      )
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      mocks.filterAttachments.mockReturnValueOnce({
        attachmentFiles: [],
        invalidAttachments: [],
        submissionId: null,
      })

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(mocks.sesSend).not.toHaveBeenCalled()
      expect($.http.post).toHaveBeenCalledOnce()
    })

    it('fails as an internal error when more than 10 attachments would go via Postman', async () => {
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      mocks.filterAttachments.mockResolvedValueOnce({
        attachmentFiles: [],
        invalidAttachments: [],
        submissionId: null,
        limitExceeded: 'attachmentCount',
      })

      const error = await sendTransactionalEmail.run!($).catch(
        (error_) => error_,
      )
      expect(mocks.filterAttachments).toHaveBeenCalledWith(
        expect.objectContaining({ maxAttachmentCount: 10 }),
      )
      expect(error).toBeInstanceOf(StepError)
      expect(error.message).toContain('Too many attachments')
      expect(error.kind).toBe('internal')
      expect($.http.post).not.toHaveBeenCalled()
    })

    it('sends more than 10 attachments via SES', async () => {
      mocks.getLdFlagValue.mockResolvedValue(true)
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      mocks.filterAttachments.mockReturnValueOnce({
        attachmentFiles: Array.from({ length: 15 }, (_, i) => ({
          fileName: `f${i}.pdf`,
          data: new Uint8Array([1]),
        })),
        invalidAttachments: [],
        submissionId: null,
      })

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()
      expect(mocks.filterAttachments).toHaveBeenCalledWith(
        expect.objectContaining({ maxAttachmentCount: undefined }),
      )
      expect(mocks.sesSend).toHaveBeenCalledOnce()
    })

    it('fails with an email size error when the body pushes an SES email over the size limit', async () => {
      mocks.getLdFlagValue.mockResolvedValue(true)
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      // The attachment is well within the attachment total. The body alone
      // breaks the (mocked) email size limit.
      $.step.parameters.body = 'a'.repeat(TEST_SES_MAX_EMAIL_SIZE_BYTES + 1)
      mocks.filterAttachments.mockReturnValueOnce({
        attachmentFiles: [
          { fileName: 'small.pdf', data: new Uint8Array(1024) },
        ],
        invalidAttachments: [],
        submissionId: null,
      })

      const error = await sendTransactionalEmail.run!($).catch(
        (error_) => error_,
      )
      expect(error).toBeInstanceOf(StepError)
      expect(error.message).toContain('Email size exceeded')
      expect(error.message).not.toContain('Total attachment size exceeded')
      expect(error.kind).toBe('config')
      expect(mocks.sesSend).not.toHaveBeenCalled()
    })

    it('counts the To and Cc headers toward the SES email size limit', async () => {
      mocks.getLdFlagValue.mockResolvedValue(true)
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      mocks.filterAttachments.mockReturnValueOnce({
        attachmentFiles: [
          { fileName: 'small.pdf', data: new Uint8Array(1024) },
        ],
        invalidAttachments: [],
        submissionId: null,
      })
      // Stands in for a combined send's headers on an email near the limit.
      mocks.recipientHeaderBytes.mockReturnValueOnce(
        TEST_SES_MAX_EMAIL_SIZE_BYTES,
      )

      const error = await sendTransactionalEmail.run!($).catch(
        (error_) => error_,
      )
      expect(error).toBeInstanceOf(StepError)
      expect(error.message).toContain('Email size exceeded')
      expect(mocks.sesSend).not.toHaveBeenCalled()
    })

    it('sends at most 3 raw SES emails at a time', async () => {
      mocks.getLdFlagValue.mockResolvedValue(true)
      $.step.parameters.destinationEmail = Array.from(
        { length: 8 },
        (_, i) => `r${i}@open.gov.sg`,
      ).join(',')
      mocks.filterAttachments.mockReturnValueOnce({
        attachmentFiles: [
          { fileName: 'report.pdf', data: new Uint8Array([1, 2, 3]) },
        ],
        invalidAttachments: [],
        submissionId: null,
      })
      let inFlight = 0
      let maxInFlight = 0
      mocks.sesSend.mockImplementation(async () => {
        inFlight++
        maxInFlight = Math.max(maxInFlight, inFlight)
        await new Promise((resolve) => setTimeout(resolve, 5))
        inFlight--

        return {}
      })

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(mocks.sesSend).toHaveBeenCalledTimes(8)
      expect(maxInFlight).toBe(3)
    })

    it('sends attachments via SES as a raw MIME message when ses_attachments_enabled is on', async () => {
      // Both ses_enabled and ses_attachments_enabled true for all recipients.
      mocks.getLdFlagValue.mockResolvedValue(true)
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      mocks.filterAttachments.mockReturnValueOnce({
        attachmentFiles: [
          { fileName: 'report.pdf', data: new Uint8Array([1, 2, 3]) },
        ],
        invalidAttachments: [],
        submissionId: null,
      })

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect($.http.post).not.toHaveBeenCalled()
      expect(mocks.sesSend).toHaveBeenCalledOnce()

      // Attachments go out as a raw MIME message, not Content.Simple.
      const [sentCommand] = mocks.sesSend.mock.calls[0] as unknown as [
        { input: { Content: { Raw: { Data: Uint8Array } } } },
      ]

      const mime = Buffer.from(sentCommand.input.Content.Raw.Data).toString(
        'utf-8',
      )

      expect(mime).toContain('multipart/mixed')
      expect(mime).toContain('report.pdf')
      expect(mime).toContain('X-Plumber-Transport: ses')
    })

    it('rejects with ATTACHMENT-SIZE-EXCEEDED when SES attachments exceed 20MB total', async () => {
      mocks.getLdFlagValue.mockResolvedValue(true)
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      mocks.filterAttachments.mockReturnValueOnce({
        attachmentFiles: [
          { fileName: 'big.pdf', data: new Uint8Array(20 * 1024 * 1024 + 1) },
        ],
        invalidAttachments: [],
        submissionId: null,
      })

      await expect(sendTransactionalEmail.run!($)).rejects.toThrow(
        'Total attachment size exceeded',
      )
      // The size guard runs before the SES API call.
      expect(mocks.sesSend).not.toHaveBeenCalled()
    })

    it('does not fail on attachment size when there are no recipients', async () => {
      $.step.parameters.destinationEmail = ''
      mocks.filterAttachments.mockResolvedValueOnce({
        attachmentFiles: [],
        invalidAttachments: [],
        submissionId: null,
        limitExceeded: 'totalSize',
      })

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()
      expect(mocks.sesSend).not.toHaveBeenCalled()
      expect($.http.post).not.toHaveBeenCalled()
    })

    it('fails as a config error and still reports invalid attachments when the total size is too large', async () => {
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      mocks.filterAttachments.mockResolvedValueOnce({
        attachmentFiles: [],
        invalidAttachments: ['virus.exe'],
        submissionId: 'abc',
        limitExceeded: 'totalSize',
      })

      const error = await sendTransactionalEmail.run!($).catch(
        (error_) => error_,
      )
      expect(error).toBeInstanceOf(StepError)
      expect(error.message).toContain('Total attachment size exceeded')
      expect(error.kind).toBe('config')
      expect(mocks.sendInvalidAttachmentsEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          submissionId: 'abc',
          invalidAttachments: ['virus.exe'],
        }),
      )
      expect(mocks.sesSend).not.toHaveBeenCalled()
      expect($.http.post).not.toHaveBeenCalled()
    })

    it('uses Postman when ses_enabled is false (default kill switch)', async () => {
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      $.step.parameters.attachments = []

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(mocks.sesSend).not.toHaveBeenCalled()
      expect($.http.post).toHaveBeenCalledOnce()
    })

    it('drops a suppressed CC from the SES call and reports it as blacklisted', async () => {
      mocks.getLdFlagValue.mockResolvedValue(true)
      // Only the CC is suppressed — the To recipient still sends.
      mocks.getSuppressedEmails.mockResolvedValueOnce(['cc-bad@open.gov.sg'])

      $.step.parameters.destinationEmail = 'recipient@open.gov.sg'
      $.step.parameters.destinationEmailCc =
        'cc-good@open.gov.sg,cc-bad@open.gov.sg'
      $.step.parameters.attachments = []

      await expect(sendTransactionalEmail.run!($)).rejects.toThrow(
        PartialStepError,
      )

      // Sent once for the single (non-suppressed) To recipient, and the
      // suppressed CC is dropped from the actual SES API call.
      expect(mocks.sesSend).toHaveBeenCalledOnce()

      const [sentCommand] = mocks.sesSend.mock.calls[0] as unknown as [
        { input: { Destination: { CcAddresses?: string[] } } },
      ]

      expect(sentCommand.input.Destination.CcAddresses).toStrictEqual([
        'cc-good@open.gov.sg',
      ])

      // The step still succeeds, and dataOut keeps the full CC list.
      expect($.setActionItem).toHaveBeenCalledWith({
        raw: expect.objectContaining({
          status: ['ACCEPTED'],
          recipient: ['recipient@open.gov.sg'],
          cc: ['cc-good@open.gov.sg', 'cc-bad@open.gov.sg'],
        }),
      })
      expect(mocks.sendBlacklistEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          blacklistedRecipients: ['cc-bad@open.gov.sg'],
        }),
      )
    })
  })

  describe('CC blacklist surfacing', () => {
    // StepError serialises its fields into `message`.
    async function runAndParseError() {
      const error = await sendTransactionalEmail.run!($).catch((e) => e)
      return { error, details: JSON.parse(error.message) }
    }

    beforeEach(() => {
      mocks.getLdFlagValue.mockResolvedValue(true)
      $.step.parameters.attachments = []
      $.step.parameters.destinationEmail = 'a@open.gov.sg,b@open.gov.sg'
      $.step.parameters.destinationEmailCc = 'cc@open.gov.sg'
    })

    it('raises a partial error with no retry button when only a CC is blacklisted', async () => {
      mocks.getSuppressedEmails.mockResolvedValueOnce(['cc@open.gov.sg'])

      const { error, details } = await runAndParseError()

      expect(error).toBeInstanceOf(PartialStepError)
      expect(details.name).toEqual('Blacklisted CC email')
      expect(details.solution).toContain('cc@open.gov.sg')
      // Nothing to retry, so no removal-form prompt either.
      expect(details.solution).not.toContain('use this form')
      expect(details.partialRetry.buttonMessage).toEqual('')
      expect(mocks.sendBlacklistEmail).toHaveBeenCalledWith(
        expect.objectContaining({ blacklistedRecipients: ['cc@open.gov.sg'] }),
      )
    })

    it('keeps the retry button and lists both sections when a To recipient is also blacklisted', async () => {
      mocks.getSuppressedEmails.mockResolvedValueOnce([
        'b@open.gov.sg',
        'cc@open.gov.sg',
      ])

      const { error, details } = await runAndParseError()

      expect(error).toBeInstanceOf(PartialStepError)
      expect(details.name).toEqual('Blacklisted recipient email')
      expect(details.solution).toContain('b@open.gov.sg')
      expect(details.solution).toContain('CC email addresses')
      expect(details.solution).toContain('cc@open.gov.sg')
      expect(details.solution).toContain('use this form')
      expect(details.partialRetry.buttonMessage).toEqual(
        'Resend to blacklisted recipients',
      )
      expect(mocks.sendBlacklistEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          blacklistedRecipients: ['b@open.gov.sg', 'cc@open.gov.sg'],
        }),
      )
    })

    it('does not mark a healthy CC as blacklisted when every To recipient is', async () => {
      mocks.getSuppressedEmails.mockResolvedValueOnce([
        'a@open.gov.sg',
        'b@open.gov.sg',
      ])

      const { error } = await runAndParseError()

      expect(error).not.toBeInstanceOf(PartialStepError)
      expect(mocks.sendBlacklistEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          blacklistedRecipients: ['a@open.gov.sg', 'b@open.gov.sg'],
        }),
      )
    })

    it('stops reporting a CC as blacklisted once it is whitelisted', async () => {
      ;($.getLastExecutionStep as ReturnType<typeof vi.fn>).mockResolvedValue({
        dataOut: {
          status: ['ACCEPTED', 'BLACKLISTED'],
          recipient: ['a@open.gov.sg', 'b@open.gov.sg'],
        },
        errorDetails: { name: 'Blacklisted recipient email' },
      })

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(mocks.sesSend).toHaveBeenCalledTimes(1)
      expect(mocks.sendBlacklistEmail).not.toHaveBeenCalled()
      expect($.setActionItem).toHaveBeenCalledWith({
        raw: expect.objectContaining({
          status: ['ACCEPTED', 'ACCEPTED'],
          cc: ['cc@open.gov.sg'],
        }),
      })
    })
  })

  describe('combined send mode (one email to all)', () => {
    type SentCommand = {
      input: {
        Destination: { ToAddresses: string[]; CcAddresses?: string[] }
        Content: { Raw?: { Data: Uint8Array } }
      }
    }
    const sentCommands = () =>
      mocks.sesSend.mock.calls.map(
        (call) => (call as unknown as [SentCommand])[0],
      )

    function emails(count: number, prefix = 'r') {
      return Array.from(
        { length: count },
        (_, i) => `${prefix}${i}@open.gov.sg`,
      )
    }

    beforeEach(() => {
      mocks.getLdFlagValue.mockResolvedValue(true)
      $.step.parameters.sendMode = 'combined'
      $.step.parameters.attachments = []
    })

    it('puts every recipient and CC on a single SES call', async () => {
      $.step.parameters.destinationEmail =
        'a@open.gov.sg,b@open.gov.sg,c@open.gov.sg'
      $.step.parameters.destinationEmailCc = 'cc1@open.gov.sg,cc2@open.gov.sg'

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(mocks.sesSend).toHaveBeenCalledTimes(1)
      expect(sentCommands()[0].input.Destination).toEqual({
        ToAddresses: ['a@open.gov.sg', 'b@open.gov.sg', 'c@open.gov.sg'],
        CcAddresses: ['cc1@open.gov.sg', 'cc2@open.gov.sg'],
      })
      expect($.setActionItem).toHaveBeenCalledWith({
        raw: expect.objectContaining({
          status: ['ACCEPTED', 'ACCEPTED', 'ACCEPTED'],
          recipient: ['a@open.gov.sg', 'b@open.gov.sg', 'c@open.gov.sg'],
          cc: ['cc1@open.gov.sg', 'cc2@open.gov.sg'],
        }),
      })
    })

    it('reports a combined send in the step output', async () => {
      $.step.parameters.destinationEmail = 'a@open.gov.sg,b@open.gov.sg'

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect($.setActionItem).toHaveBeenCalledWith({
        raw: expect.objectContaining({ sendMode: 'combined' }),
      })
      expect($.setActionItem).not.toHaveBeenCalledWith({
        raw: expect.objectContaining({ sendModeNote: expect.anything() }),
      })
    })

    it('defaults to combined mode when the step has no sendMode', async () => {
      delete $.step.parameters.sendMode
      $.step.parameters.destinationEmail = 'a@open.gov.sg,b@open.gov.sg'

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(mocks.sesSend).toHaveBeenCalledTimes(1)
      expect(sentCommands()[0].input.Destination.ToAddresses).toHaveLength(2)
    })

    it('chunks 120 recipients with no CC into 50/50/20', async () => {
      $.step.parameters.destinationEmail = emails(120).join(',')

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(
        sentCommands().map((c) => c.input.Destination.ToAddresses.length),
      ).toEqual([50, 50, 20])
      expect($.setActionItem).toHaveBeenCalledWith({
        raw: expect.objectContaining({
          status: Array(120).fill('ACCEPTED'),
        }),
      })
    })

    it('sends one email per recipient when the combined kill switch is off', async () => {
      mocks.getLdFlagValue.mockImplementation(
        async (flag: string) => flag !== 'ses_combined_send_enabled',
      )
      $.step.parameters.destinationEmail =
        'a@open.gov.sg,b@open.gov.sg,c@open.gov.sg'
      $.step.parameters.destinationEmailCc = 'cc@open.gov.sg'

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(sentCommands().map((c) => c.input.Destination)).toEqual([
        { ToAddresses: ['a@open.gov.sg'], CcAddresses: ['cc@open.gov.sg'] },
        { ToAddresses: ['b@open.gov.sg'], CcAddresses: ['cc@open.gov.sg'] },
        { ToAddresses: ['c@open.gov.sg'], CcAddresses: ['cc@open.gov.sg'] },
      ])
      expect($.setActionItem).toHaveBeenCalledWith({
        raw: expect.objectContaining({
          sendMode: 'individual',
          sendModeNote:
            'One email to all is paused, so this email was sent individually.',
        }),
      })
    })

    it('logs the send mode and chunk size when a chunk fails', async () => {
      const errorSpy = vi.spyOn(logger, 'error')
      $.step.parameters.destinationEmail = emails(60).join(',')
      const throttled = new TooManyRequestsException({
        message: 'Rate exceeded',
        $metadata: { httpStatusCode: 429 },
      })
      mocks.sesSend
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(throttled as never)

      await expect(sendTransactionalEmail.run!($)).rejects.toThrow(
        RetriableError,
      )

      expect(errorSpy).toHaveBeenCalledWith(
        'Email send failed via SES',
        expect.objectContaining({
          event: 'postman-step-ses-email-failed',
          sendMode: 'combined',
          recipientCount: 10,
        }),
      )
    })

    it('fails every recipient in a chunk together, leaving other chunks intact', async () => {
      $.step.parameters.destinationEmail = emails(60).join(',')
      const throttled = new TooManyRequestsException({
        message: 'Rate exceeded',
        $metadata: { httpStatusCode: 429 },
      })
      mocks.sesSend
        .mockResolvedValueOnce({})
        .mockRejectedValueOnce(throttled as never)

      await expect(sendTransactionalEmail.run!($)).rejects.toThrow(
        RetriableError,
      )

      const raw = ($.setActionItem as ReturnType<typeof vi.fn>).mock.calls[0][0]
        .raw
      expect(raw.status.slice(0, 50)).toEqual(Array(50).fill('ACCEPTED'))
      expect(raw.status.slice(50)).toEqual(Array(10).fill('RATE-LIMITED'))
    })

    it('excludes suppressed recipients before the single send and keeps input order', async () => {
      mocks.getSuppressedEmails.mockResolvedValueOnce([
        'b@open.gov.sg',
        'c@open.gov.sg',
      ])
      $.step.parameters.destinationEmail =
        'a@open.gov.sg,b@open.gov.sg,c@open.gov.sg'

      await expect(sendTransactionalEmail.run!($)).rejects.toThrow(
        PartialStepError,
      )

      expect(mocks.sesSend).toHaveBeenCalledTimes(1)
      expect(sentCommands()[0].input.Destination.ToAddresses).toEqual([
        'a@open.gov.sg',
      ])
      expect($.setActionItem).toHaveBeenCalledWith({
        raw: expect.objectContaining({
          status: ['ACCEPTED', 'BLACKLISTED', 'BLACKLISTED'],
          recipient: ['a@open.gov.sg', 'b@open.gov.sg', 'c@open.gov.sg'],
        }),
      })
    })

    it('makes no SES call and fails the step when every recipient is suppressed', async () => {
      mocks.getSuppressedEmails.mockResolvedValueOnce([
        'a@open.gov.sg',
        'b@open.gov.sg',
      ])
      $.step.parameters.destinationEmail = 'a@open.gov.sg,b@open.gov.sg'

      const run = sendTransactionalEmail.run!($)
      await expect(run).rejects.toThrow('Blacklisted recipient email')
      await expect(run).rejects.not.toThrow(PartialStepError)

      expect(mocks.sesSend).not.toHaveBeenCalled()
      expect($.setActionItem).not.toHaveBeenCalled()
    })

    it('resends only the previously failed recipients as one combined email on retry', async () => {
      $.step.parameters.destinationEmail =
        'a@open.gov.sg,b@open.gov.sg,c@open.gov.sg'
      ;($.getLastExecutionStep as ReturnType<typeof vi.fn>).mockResolvedValue({
        dataOut: {
          status: ['ACCEPTED', 'BLACKLISTED', 'BLACKLISTED'],
          recipient: ['a@open.gov.sg', 'b@open.gov.sg', 'c@open.gov.sg'],
        },
        errorDetails: { name: 'Blacklisted recipient email' },
      })

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(mocks.sesSend).toHaveBeenCalledTimes(1)
      expect(sentCommands()[0].input.Destination.ToAddresses).toEqual([
        'b@open.gov.sg',
        'c@open.gov.sg',
      ])
      expect($.setActionItem).toHaveBeenCalledWith({
        raw: expect.objectContaining({
          status: ['ACCEPTED', 'ACCEPTED', 'ACCEPTED'],
          recipient: ['a@open.gov.sg', 'b@open.gov.sg', 'c@open.gov.sg'],
        }),
      })
    })

    it('lists every batch recipient in the raw MIME To header, with Cc on every batch', async () => {
      $.step.parameters.destinationEmail = emails(51).join(',')
      $.step.parameters.destinationEmailCc = 'cc@open.gov.sg'
      mocks.filterAttachments.mockReturnValueOnce({
        attachmentFiles: [
          { fileName: 'report.pdf', data: new Uint8Array([1, 2, 3]) },
        ],
        invalidAttachments: [],
        submissionId: null,
      })

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      const [first, second] = sentCommands().map((c) =>
        Buffer.from(c.input.Content.Raw!.Data).toString('utf-8'),
      )
      // 49 To + 1 Cc fills each batch.
      expect(first).toMatch(/^To: r0@open\.gov\.sg, r1@open\.gov\.sg/)
      expect(first).toContain('r48@open.gov.sg')
      expect(first).toContain('Cc: cc@open.gov.sg')
      expect(second).toMatch(/^To: r49@open\.gov\.sg, r50@open\.gov\.sg\r\n/)
      expect(second).toContain('Cc: cc@open.gov.sg')
    })

    it('falls back to individual Postman sends when LD routes away from SES', async () => {
      // Only the SES routing flags are off. Combined mode itself is not paused.
      mocks.getLdFlagValue.mockImplementation(
        async (flag: string) => flag === 'ses_combined_send_enabled',
      )
      $.step.parameters.destinationEmail = 'a@open.gov.sg,b@open.gov.sg'

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(mocks.sesSend).not.toHaveBeenCalled()
      expect($.http.post).toHaveBeenCalledTimes(2)
      // Not paused, so no note. The output still shows the individual sends.
      expect($.setActionItem).toHaveBeenCalledWith({
        raw: expect.objectContaining({ sendMode: 'individual' }),
      })
      expect($.setActionItem).not.toHaveBeenCalledWith({
        raw: expect.objectContaining({ sendModeNote: expect.anything() }),
      })
    })

    it('sends to the test runner only on a test run', async () => {
      $.execution.testRun = true
      $.step.parameters.destinationEmail = 'a@open.gov.sg,b@open.gov.sg'

      await expect(
        sendTransactionalEmail.testRun!($, {}),
      ).resolves.not.toThrow()

      expect(mocks.sesSend).toHaveBeenCalledTimes(1)
      expect(sentCommands()[0].input.Destination.ToAddresses).toEqual([
        'tester@open.gov.sg',
      ])
    })
  })
})
