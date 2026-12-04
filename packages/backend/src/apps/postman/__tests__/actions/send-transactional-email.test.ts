import { SESv2Client } from '@aws-sdk/client-sesv2'
import type { IGlobalVariable, IHttpClient, IUser } from '@plumber/types'
import type { AxiosError } from 'axios'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import type { Mock } from 'vitest'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { z } from 'zod'

import appConfig from '@/config/app'
import HttpError from '@/errors/http'
import PartialStepError from '@/errors/partial-error'
import RetriableError from '@/errors/retriable-error'
import StepError from '@/errors/step'
import { COMMON_S3_BUCKET, parseS3Id } from '@/helpers/s3'
import EmailSuppressionEntry from '@/models/email-suppression-entry'
import ExecutionStep from '@/models/execution-step'
import {
  resetLdFlags,
  setLdFlagOnlyForUsers,
  setLdFlags,
} from '@/test/launch-darkly-flags'
import { errorOnUnhandledInternetRequest } from '@/test/msw/unhandled-frame'

import { makeHttpError } from '../../../../../test/utils/make-http-error'
import sendTransactionalEmail from '../../actions/send-transactional-email'

const mocks = vi.hoisted(() => {
  // @/config/app reads it once at load, before any test runs.
  vi.stubEnv('LAUNCH_DARKLY_USE_TEST_DATA', 'true')

  return {
    getDefaultReplyTo:
      vi.fn<
        (typeof import('../../common/parameters-helper'))['getDefaultReplyTo']
      >(),
    headObjectFromS3Id:
      vi.fn<(typeof import('@/helpers/s3'))['headObjectFromS3Id']>(),
    sendBlacklistEmail:
      vi.fn<
        (typeof import('../../common/send-blacklist-email'))['sendBlacklistEmail']
      >(),
    sendInvalidAttachmentsEmail:
      vi.fn<
        (typeof import('../../common/send-invalid-attachments-email'))['sendInvalidAttachmentsEmail']
      >(),
    getSesClient:
      vi.fn<(typeof import('@/helpers/ses-email-helper'))['getSesClient']>(),
  }
})

// The real client would assume an IAM role through STS first.
vi.mock(import('@/helpers/ses-email-helper'), async (importOriginal) => ({
  ...(await importOriginal()),
  getSesClient: mocks.getSesClient,
}))

vi.mock(import('@/helpers/s3'), async (importOriginal) => ({
  ...(await importOriginal()),
  headObjectFromS3Id: mocks.headObjectFromS3Id,
}))

// Encoding a 30MB HTML body is slow enough to time out on CI runners.
const { TEST_SES_MAX_EMAIL_SIZE_BYTES } = vi.hoisted(() => ({
  TEST_SES_MAX_EMAIL_SIZE_BYTES: 256 * 1024,
}))

vi.mock(import('../../common/constants'), async (importOriginal) => ({
  ...(await importOriginal()),
  SES_MAX_EMAIL_SIZE_BYTES: TEST_SES_MAX_EMAIL_SIZE_BYTES,
}))

vi.mock(import('../../common/parameters-helper'), async (importOriginal) => ({
  ...(await importOriginal()),
  getDefaultReplyTo: mocks.getDefaultReplyTo,
}))

vi.mock(
  import('../../common/send-blacklist-email'),
  async (importOriginal) => ({
    ...(await importOriginal()),
    sendBlacklistEmail: mocks.sendBlacklistEmail,
  }),
)

vi.mock(
  import('../../common/send-invalid-attachments-email'),
  async (importOriginal) => ({
    ...(await importOriginal()),
    sendInvalidAttachmentsEmail: mocks.sendInvalidAttachmentsEmail,
  }),
)

const SES_SEND_EMAIL_URL = `https://email.${appConfig.ses.region}.amazonaws.com/v2/email/outbound-emails`

const sesSendEmailRequestSchema = z.object({
  FromEmailAddress: z.string(),
  Destination: z.object({ CcAddresses: z.array(z.string()).optional() }),
  Content: z.object({
    Simple: z
      .object({
        Headers: z.array(z.object({ Name: z.string(), Value: z.string() })),
      })
      .optional(),
    Raw: z.object({ Data: z.string() }).optional(),
  }),
})

const sesServer = setupServer()

const previousExecutionStep = (dataOut: {
  status: string[]
  recipient: string[]
}): ExecutionStep =>
  ExecutionStep.fromJson(
    {
      status: 'success',
      errorDetails: { name: 'error error', solution: 'error error' },
      dataOut,
    },
    { skipValidation: true },
  )

describe('send transactional email', () => {
  let $: IGlobalVariable
  let httpPost: Mock<IHttpClient['post']>
  let getLastExecutionStep: Mock<IGlobalVariable['getLastExecutionStep']>

  let getSuppressedEmails: Mock<
    typeof EmailSuppressionEntry.getSuppressedEmails
  >

  let sesEmails: z.infer<typeof sesSendEmailRequestSchema>[]
  let storedAttachmentData: Map<string, Uint8Array>

  beforeAll(() => {
    sesServer.listen({
      onUnhandledFrame: (unhandled) =>
        errorOnUnhandledInternetRequest(unhandled),
    })
  })

  beforeEach(() => {
    sesEmails = []
    sesServer.use(
      http.post(SES_SEND_EMAIL_URL, async ({ request }) => {
        sesEmails.push(sesSendEmailRequestSchema.parse(await request.json()))

        return HttpResponse.json({ MessageId: 'ses-message-id' })
      }),
    )
    mocks.getSesClient.mockReturnValue(
      new SESv2Client({
        region: appConfig.ses.region,
        credentials: { accessKeyId: 'test', secretAccessKey: 'test' },
      }),
    )
    getSuppressedEmails = vi
      .spyOn(EmailSuppressionEntry, 'getSuppressedEmails')
      .mockResolvedValue([])

    mocks.getDefaultReplyTo.mockResolvedValue('replyTo@open.gov.sg')
    storedAttachmentData = new Map()
    mocks.headObjectFromS3Id.mockImplementation((id) => {
      const data = storedAttachmentData.get(id) ?? new Uint8Array([0])

      return Promise.resolve({
        name: parseS3Id(id)?.objectName ?? '',
        sizeInBytes: data.byteLength,
        read: () => Promise.resolve(data),
      })
    })

    httpPost = vi.fn<IHttpClient['post']>().mockResolvedValue({
      data: {
        params: {
          body: 'test body',
          subject: 'test subject',
          from: 'jack',
          reply_to: 'replyTo@open.gov.sg',
        },
      },
    })
    getLastExecutionStep = vi.fn<IGlobalVariable['getLastExecutionStep']>()

    $ = {
      setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
      http: {
        post: httpPost,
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
      getLastExecutionStep,
    } as unknown as IGlobalVariable
  })

  afterEach(async () => {
    sesServer.resetHandlers()
    await resetLdFlags()
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  afterAll(() => {
    sesServer.close()
  })

  it("invokes Postman's API to send transactional email", async () => {
    await expect(sendTransactionalEmail.run!($)).to.resolves.not.toThrow()
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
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
      httpPost.mockRejectedValueOnce(httpError)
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
      httpPost.mockRejectedValueOnce(httpError)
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
    httpPost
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
    httpPost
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
    httpPost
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
    httpPost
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
    getLastExecutionStep.mockResolvedValueOnce(
      previousExecutionStep({
        status: ['BLACKLISTED', 'ACCEPTED', 'RATE-LIMITED', 'ACCEPTED'],
        recipient: recipients,
      }),
    )
    await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()
    expect($.http.post).toHaveBeenCalledTimes(2)
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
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
    getLastExecutionStep.mockResolvedValueOnce(
      previousExecutionStep({
        status: [
          'BLACKLISTED',
          'ACCEPTED',
          'INTERMITTENT-ERROR',
          'ERROR',
          'RATE-LIMITED',
        ],
        recipient: recipients,
      }),
    )
    $.execution.testRun = false
    await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()
    expect($.http.post).toHaveBeenCalledTimes(4)
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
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
    getLastExecutionStep.mockResolvedValueOnce(
      previousExecutionStep({
        status: [
          'BLACKLISTED',
          'ACCEPTED',
          'INTERMITTENT-ERROR',
          'ERROR',
          'RATE-LIMITED',
        ],
        recipient: recipients,
      }),
    )
    $.execution.testRun = true
    await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()
    expect($.http.post).toHaveBeenCalledOnce()
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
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
    expect(mocks.headObjectFromS3Id).not.toHaveBeenCalled()
  })

  it('should filter out invalid attachments and send notification email', async () => {
    const recipients = ['recipient1@open.gov.sg', 'recipient2@open.gov.sg']
    $.step.parameters.destinationEmail = recipients.join(',')
    $.step.parameters.attachments = [
      `s3:${COMMON_S3_BUCKET}:abc/file 1.txt`,
      `s3:${COMMON_S3_BUCKET}:abc/file-2.svg`,
    ]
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
      `s3:${COMMON_S3_BUCKET}:abc/file 1.txt`,
      `s3:${COMMON_S3_BUCKET}:abc/file-2.svg`,
    ]

    httpPost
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
      await setLdFlags({ ses_enabled: true, ses_attachments_enabled: true })
      $.step.parameters.destinationEmail = 'a@open.gov.sg,b@open.gov.sg'
      $.step.parameters.attachments = []

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect($.http.post).not.toHaveBeenCalled()
      expect(sesEmails).toHaveLength(2)

      // Every SES-direct message carries the transport marker header.
      const [sentEmail] = sesEmails

      expect(sentEmail.Content.Simple?.Headers).toContainEqual({
        Name: 'X-Plumber-Transport',
        Value: 'ses',
      })
    })

    it('quotes a comma sender name for SES but keeps dataOut unquoted', async () => {
      await setLdFlags({ ses_enabled: true, ses_attachments_enabled: true })
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      $.step.parameters.senderName = 'Acme, Inc'
      $.step.parameters.attachments = []

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      // SES gets the RFC 5322-quoted display name...
      const [sentEmail] = sesEmails

      expect(sentEmail.FromEmailAddress).toBe(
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
      await setLdFlagOnlyForUsers('ses_enabled', ['a@open.gov.sg'])
      $.step.parameters.destinationEmail = 'a@open.gov.sg,b@gmail.com'
      $.step.parameters.attachments = []

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(sesEmails).toHaveLength(0)
      expect($.http.post).toHaveBeenCalledTimes(2)
    })

    it('falls back to Postman when attachments are present but ses_attachments_enabled is off', async () => {
      // ses_enabled is on for everyone, but the attachment kill-switch is off.
      await setLdFlags({ ses_enabled: true, ses_attachments_enabled: false })
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      $.step.parameters.attachments = ['s3:my-bucket:abcd/f.txt']

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(sesEmails).toHaveLength(0)
      expect($.http.post).toHaveBeenCalledOnce()
    })

    it('does not flip to SES when configured attachments are all filtered out', async () => {
      // ses_enabled on, ses_attachments_enabled off. Attachments are configured
      // (raw list non-empty) but filtering strips them all — the transport must
      // stay on Postman rather than flip to SES on the now-empty attachment list.
      await setLdFlags({ ses_enabled: true, ses_attachments_enabled: false })
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      // Postman rejects .svg, so its own filtering strips the only attachment.
      $.step.parameters.attachments = ['s3:my-bucket:abcd/f.svg']

      await expect(sendTransactionalEmail.run!($)).rejects.toThrow(
        PartialStepError,
      )

      expect(sesEmails).toHaveLength(0)
      expect($.http.post).toHaveBeenCalledOnce()
    })

    it('fails as an internal error when more than 10 attachments would go via Postman', async () => {
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      $.step.parameters.attachments = Array.from(
        { length: 11 },
        (_, i) => `s3:my-bucket:abcd/f${i}.pdf`,
      )

      const run = sendTransactionalEmail.run!($)
      await expect(run).rejects.toThrow(StepError)
      await expect(run).rejects.toThrow('Too many attachments')
      await expect(run).rejects.toMatchObject({ kind: 'internal' })
      expect($.http.post).not.toHaveBeenCalled()
    })

    it('sends more than 10 attachments via SES', async () => {
      await setLdFlags({ ses_enabled: true, ses_attachments_enabled: true })
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      $.step.parameters.attachments = Array.from(
        { length: 15 },
        (_, i) => `s3:my-bucket:abcd/f${i}.pdf`,
      )

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()
      expect(sesEmails).toHaveLength(1)
    })

    it('fails with an email size error when the body pushes an SES email over the size limit', async () => {
      await setLdFlags({ ses_enabled: true, ses_attachments_enabled: true })
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      // The attachment is well within the attachment total. The body alone
      // breaks the (mocked) email size limit.
      $.step.parameters.body = 'a'.repeat(TEST_SES_MAX_EMAIL_SIZE_BYTES + 1)
      $.step.parameters.attachments = ['s3:my-bucket:abcd/small.pdf']
      storedAttachmentData.set(
        's3:my-bucket:abcd/small.pdf',
        new Uint8Array(1024),
      )

      const run = sendTransactionalEmail.run!($)
      await expect(run).rejects.toThrow(StepError)
      await expect(run).rejects.toThrow('Email size exceeded')
      await expect(run).rejects.toMatchObject({ kind: 'config' })
      await expect(run).rejects.not.toThrow('Total attachment size exceeded')
      expect(sesEmails).toHaveLength(0)
    })

    it('sends at most 3 raw SES emails at a time', async () => {
      await setLdFlags({ ses_enabled: true, ses_attachments_enabled: true })
      $.step.parameters.destinationEmail = Array.from(
        { length: 8 },
        (_, i) => `r${i}@open.gov.sg`,
      ).join(',')
      $.step.parameters.attachments = ['s3:my-bucket:abcd/report.pdf']

      let inFlight = 0
      let maxInFlight = 0
      sesServer.use(
        http.post(SES_SEND_EMAIL_URL, async ({ request }) => {
          inFlight++
          maxInFlight = Math.max(maxInFlight, inFlight)
          await new Promise((resolve) => setTimeout(resolve, 5))
          inFlight--
          sesEmails.push(sesSendEmailRequestSchema.parse(await request.json()))

          return HttpResponse.json({ MessageId: 'ses-message-id' })
        }),
      )

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(sesEmails).toHaveLength(8)
      expect(maxInFlight).toBe(3)
    })

    it('sends attachments via SES as a raw MIME message when ses_attachments_enabled is on', async () => {
      await setLdFlags({ ses_enabled: true, ses_attachments_enabled: true })
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      $.step.parameters.attachments = ['s3:my-bucket:abcd/report.pdf']

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect($.http.post).not.toHaveBeenCalled()
      expect(sesEmails).toHaveLength(1)

      // Attachments go out as a raw MIME message, not Content.Simple.
      const [sentEmail] = sesEmails

      const mime = Buffer.from(
        sentEmail.Content.Raw?.Data ?? '',
        'base64',
      ).toString('utf-8')

      expect(mime).toContain('multipart/mixed')
      expect(mime).toContain('report.pdf')
      expect(mime).toContain('X-Plumber-Transport: ses')
    })

    it('rejects with ATTACHMENT-SIZE-EXCEEDED when SES attachments exceed 20MB total', async () => {
      await setLdFlags({ ses_enabled: true, ses_attachments_enabled: true })
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      $.step.parameters.attachments = ['s3:my-bucket:abcd/big.pdf']
      storedAttachmentData.set(
        's3:my-bucket:abcd/big.pdf',
        new Uint8Array(20 * 1024 * 1024 + 1),
      )

      await expect(sendTransactionalEmail.run!($)).rejects.toThrow(
        'Total attachment size exceeded',
      )
      // The size guard runs before the SES API call.
      expect(sesEmails).toHaveLength(0)
    })

    it('does not fail on attachment size when there are no recipients', async () => {
      $.step.parameters.destinationEmail = ''
      $.step.parameters.attachments = ['s3:my-bucket:abcd/big.pdf']
      storedAttachmentData.set(
        's3:my-bucket:abcd/big.pdf',
        new Uint8Array(20 * 1024 * 1024 + 1),
      )

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()
      expect(sesEmails).toHaveLength(0)
      expect($.http.post).not.toHaveBeenCalled()
    })

    it('fails as a config error and still reports invalid attachments when the total size is too large', async () => {
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      $.step.parameters.attachments = [
        `s3:${COMMON_S3_BUCKET}:abc/big.pdf`,
        `s3:${COMMON_S3_BUCKET}:abc/virus.exe`,
      ]
      storedAttachmentData.set(
        `s3:${COMMON_S3_BUCKET}:abc/big.pdf`,
        new Uint8Array(20 * 1024 * 1024 + 1),
      )

      const run = sendTransactionalEmail.run!($)
      await expect(run).rejects.toThrow(StepError)
      await expect(run).rejects.toThrow('Total attachment size exceeded')
      await expect(run).rejects.toMatchObject({ kind: 'config' })
      expect(mocks.sendInvalidAttachmentsEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          submissionId: 'abc',
          invalidAttachments: ['virus.exe'],
        }),
      )
      expect(sesEmails).toHaveLength(0)
      expect($.http.post).not.toHaveBeenCalled()
    })

    it('uses Postman when ses_enabled is false (default kill switch)', async () => {
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      $.step.parameters.attachments = []

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(sesEmails).toHaveLength(0)
      expect($.http.post).toHaveBeenCalledOnce()
    })

    it('drops a suppressed CC from the SES call but keeps it in dataOut', async () => {
      await setLdFlags({ ses_enabled: true, ses_attachments_enabled: true })
      // Only the CC is suppressed — the To recipient still sends.
      getSuppressedEmails.mockResolvedValueOnce(['cc-bad@open.gov.sg'])

      $.step.parameters.destinationEmail = 'recipient@open.gov.sg'
      $.step.parameters.destinationEmailCc =
        'cc-good@open.gov.sg,cc-bad@open.gov.sg'
      $.step.parameters.attachments = []

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      // Sent once for the single (non-suppressed) To recipient, and the
      // suppressed CC is dropped from the actual SES API call.
      expect(sesEmails).toHaveLength(1)

      const [sentEmail] = sesEmails

      expect(sentEmail.Destination.CcAddresses).toStrictEqual([
        'cc-good@open.gov.sg',
      ])

      // ...but the full CC list (including the suppressed address) is still
      // reported in dataOut, since CC status is not tracked.
      expect($.setActionItem).toHaveBeenCalledWith({
        raw: expect.objectContaining({
          status: ['ACCEPTED'],
          recipient: ['recipient@open.gov.sg'],
          cc: ['cc-good@open.gov.sg', 'cc-bad@open.gov.sg'],
        }),
      })
    })
  })
})
