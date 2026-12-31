/**
 * Business-critical rules for Email by Postman:
 * 1. "A real run always sends to the configured recipients. A test run sends
 *    to the test runner unless the user picks the entered recipients."
 * 2. "A retry resends only to recipients not yet accepted."
 * 3. "Saved steps keep their send mode. v1 steps are pinned to individual, and
 *    a v2 step saved without the key sends as combined."
 * 4. "Filtering attachments never flips the transport between attempts."
 * 5. "A step only loads attachments that belong to its own pipe."
 * 6. "Whitespace in the subject and sender name is collapsed."
 * 7. "Test runs never strip attachments on their own."
 *
 * The developer specified these rules. A failing test here means the
 * implementation regressed. Confirm with the user before loosening or
 * deleting an assertion.
 *
 * The CC rules for combined send mode live in
 * `actions/send-transactional-email.critical.test.ts`. The table variable
 * limits live in `actions/send-transactional-email-table-variables.critical.test.ts`.
 */
import { Readable } from 'node:stream'

import type { ServiceInputTypes, ServiceOutputTypes } from '@aws-sdk/client-s3'
import { SESv2Client } from '@aws-sdk/client-sesv2'
import type { IGlobalVariable, IHttpClient, IUser } from '@plumber/types'
import { sdkStreamMixin } from '@smithy/smithy-client'
import type FormData from 'form-data'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import type { Mock } from 'vitest'
import {
  afterAll,
  afterEach,
  assert,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { z } from 'zod'

import appConfig from '@/config/app'
import PartialStepError from '@/errors/partial-error'
import { COMMON_S3_BUCKET, parseS3Id } from '@/helpers/s3'
import EmailSuppressionEntry from '@/models/email-suppression-entry'
import ExecutionStep from '@/models/execution-step'
import { resetLdFlags, setLdFlags } from '@/test/launch-darkly-flags'
import { errorOnUnhandledInternetRequest } from '@/test/msw/unhandled-frame'

import sendTransactionalEmail from '../actions/send-transactional-email'
import { transactionalEmailSchema } from '../common/parameters'
import {
  addLegacySendMode,
  stepTransformer,
} from '../common/transform-step-parameters'

type S3Answer = (command: {
  commandName: string | undefined
  input: ServiceInputTypes
}) => Promise<ServiceOutputTypes>

const mocks = vi.hoisted(() => {
  // @/config/app reads it once at load, before any test runs.
  vi.stubEnv('LAUNCH_DARKLY_USE_TEST_DATA', 'true')

  return {
    answerS3Command: vi.fn<S3Answer>(),
    getDefaultReplyTo:
      vi.fn<
        (typeof import('../common/parameters-helper'))['getDefaultReplyTo']
      >(),
    headObjectFromS3Id:
      vi.fn<(typeof import('@/helpers/s3'))['headObjectFromS3Id']>(),
    sendBlacklistEmail:
      vi.fn<
        (typeof import('../common/send-blacklist-email'))['sendBlacklistEmail']
      >(),
    sendInvalidAttachmentsEmail:
      vi.fn<
        (typeof import('../common/send-invalid-attachments-email'))['sendInvalidAttachmentsEmail']
      >(),
    getSesClient:
      vi.fn<(typeof import('@/helpers/ses-email-helper'))['getSesClient']>(),
  }
})

// s3.ts builds its client at import, so rule 5 runs the real flow ID check against answers from the test.
vi.mock('@aws-sdk/client-s3', async (importOriginal) => {
  const original = await importOriginal<typeof import('@aws-sdk/client-s3')>()

  return {
    ...original,
    S3Client: class extends original.S3Client {
      constructor(...config: ConstructorParameters<typeof original.S3Client>) {
        super(...config)
        this.middlewareStack.add(
          (_next, context) =>
            async ({ input }: { input: ServiceInputTypes }) => ({
              output: await mocks.answerS3Command({
                commandName: context.commandName,
                input,
              }),
              response: {},
            }),
          {
            step: 'initialize',
            priority: 'high',
            name: 'answerS3CommandInTest',
          },
        )
      }
    },
  }
})

// The real client would assume an IAM role through STS first.
vi.mock('@/helpers/ses-email-helper', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/helpers/ses-email-helper')>()),
  getSesClient: mocks.getSesClient,
}))

vi.mock('@/helpers/s3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/helpers/s3')>()),
  headObjectFromS3Id: mocks.headObjectFromS3Id,
}))

vi.mock('../common/parameters-helper', async (importOriginal) => ({
  ...(await importOriginal()),
  getDefaultReplyTo: mocks.getDefaultReplyTo,
}))

vi.mock('../common/send-blacklist-email', async (importOriginal) => ({
  ...(await importOriginal()),
  sendBlacklistEmail: mocks.sendBlacklistEmail,
}))

vi.mock('../common/send-invalid-attachments-email', async (importOriginal) => ({
  ...(await importOriginal()),
  sendInvalidAttachmentsEmail: mocks.sendInvalidAttachmentsEmail,
}))

const SES_SEND_EMAIL_URL = `https://email.${appConfig.ses.region}.amazonaws.com/v2/email/outbound-emails`

const sesSendEmailRequestSchema = z.object({
  FromEmailAddress: z.string(),
  Destination: z.object({
    ToAddresses: z.array(z.string()).optional(),
    CcAddresses: z.array(z.string()).optional(),
  }),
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

const POSTMAN_RECIPIENT_FIELD = /name="recipient"\r\n\r\n([^\r]*)/
const POSTMAN_CC_FIELD = /name="cc"\r\n\r\n([^\r]*)/

const previousExecutionStep = (
  dataOut: {
    status: string[]
    recipient: string[]
  },
  errorName = 'error error',
): ExecutionStep =>
  ExecutionStep.fromJson(
    {
      status: 'success',
      errorDetails: { name: errorName, solution: 'error error' },
      dataOut,
    },
    { skipValidation: true },
  )

describe('send transactional email', () => {
  let $: IGlobalVariable
  let httpPost: Mock<IHttpClient['post']>
  let getLastExecutionStep: Mock<IGlobalVariable['getLastExecutionStep']>
  let sesEmails: z.infer<typeof sesSendEmailRequestSchema>[]
  let storedAttachmentData: Map<string, Uint8Array>

  const sentDestinations = () => sesEmails.map((email) => email.Destination)

  const sentPostmanAddresses = () =>
    httpPost.mock.calls.map((call: unknown[]) => {
      const sentBody = (call[1] as FormData).getBuffer().toString()
      const cc = POSTMAN_CC_FIELD.exec(sentBody)?.[1]

      return {
        recipient: POSTMAN_RECIPIENT_FIELD.exec(sentBody)?.[1],
        cc: cc === undefined ? undefined : JSON.parse(cc),
      }
    })

  const useCombinedSendMode = () => {
    beforeEach(async () => {
      await setLdFlags({ ses_enabled: true, ses_attachments_enabled: true })
      $.step.parameters.sendMode = 'combined'
      $.step.parameters.attachments = []
    })
  }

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
    vi.spyOn(EmailSuppressionEntry, 'getSuppressedEmails').mockResolvedValue([])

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
          // Mirrors what the v1 → v2 step transformer injects into steps that
          // predate the send-mode toggle.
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

  // Rule 1
  describe('test-run recipient override', () => {
    it("redirects email to the test runner's address and drops CCs when testRun is true", async () => {
      $.step.parameters.destinationEmail = 'recipient@example.com'
      $.step.parameters.destinationEmailCc = 'cc@example.com'
      $.user!.email = 'me@example.com'
      $.execution.testRun = true

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()
      expect(sentPostmanAddresses()).toStrictEqual([
        { recipient: 'me@example.com', cc: undefined },
      ])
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
      expect(sentPostmanAddresses()).toStrictEqual(
        recipients.map((recipient) => ({ recipient, cc: ccRecipients })),
      )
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
      expect(sentPostmanAddresses()).toStrictEqual([
        { recipient: 'me@example.com', cc: undefined },
      ])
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
      expect(sentPostmanAddresses()).toStrictEqual(
        recipients.map((recipient) => ({ recipient, cc: ccRecipients })),
      )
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
        expect(sentPostmanAddresses()).toStrictEqual([
          { recipient: 'me@example.com', cc: undefined },
        ])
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
      expect(sentPostmanAddresses()).toStrictEqual([
        { recipient: 'collaborator@example.com', cc: undefined },
      ])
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

  // Rule 1
  describe('combined send mode: test run recipients', () => {
    useCombinedSendMode()

    it('sends to the test runner only on a test run', async () => {
      $.execution.testRun = true
      $.step.parameters.destinationEmail = 'a@open.gov.sg,b@open.gov.sg'

      await expect(
        sendTransactionalEmail.testRun!($, {}),
      ).resolves.not.toThrow()

      expect(sesEmails).toHaveLength(1)
      expect(sentDestinations()[0].ToAddresses).toStrictEqual([
        'tester@open.gov.sg',
      ])
    })
  })

  // Rule 2
  it('retries only the blacklisted and rate-limited recipients', async () => {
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
    expect(sentPostmanAddresses()).toStrictEqual([
      { recipient: 'recipient1@open.gov.sg', cc: undefined },
      { recipient: 'recipient3@open.gov.sg', cc: undefined },
    ])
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

  it('retries every recipient whose status is not accepted', async () => {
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
    expect(sentPostmanAddresses()).toStrictEqual(
      [recipients[0], recipients[2], recipients[3], recipients[4]].map(
        (recipient) => ({ recipient, cc: undefined }),
      ),
    )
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
    expect(sentPostmanAddresses()).toStrictEqual([
      { recipient: $.user!.email, cc: undefined },
    ])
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

  // Rule 2
  it('resends the CC copy with each remaining recipient but skips an accepted one', async () => {
    const recipients = ['accepted@open.gov.sg', 'failed@open.gov.sg']
    $.step.parameters.destinationEmail = recipients.join(',')
    $.step.parameters.destinationEmailCc = 'cc@open.gov.sg'
    getLastExecutionStep.mockResolvedValueOnce(
      previousExecutionStep({
        status: ['ACCEPTED', 'INTERMITTENT-ERROR'],
        recipient: recipients,
      }),
    )

    await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

    expect(sentPostmanAddresses()).toStrictEqual([
      { recipient: 'failed@open.gov.sg', cc: ['cc@open.gov.sg'] },
    ])
  })

  // Rule 2
  describe('combined send mode: retry', () => {
    useCombinedSendMode()

    it('resends only the previously failed recipients as one combined email on retry', async () => {
      $.step.parameters.destinationEmail =
        'a@open.gov.sg,b@open.gov.sg,c@open.gov.sg'
      getLastExecutionStep.mockResolvedValue(
        previousExecutionStep(
          {
            status: ['ACCEPTED', 'BLACKLISTED', 'BLACKLISTED'],
            recipient: ['a@open.gov.sg', 'b@open.gov.sg', 'c@open.gov.sg'],
          },
          'Blacklisted recipient email',
        ),
      )

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(sesEmails).toHaveLength(1)
      expect(sentDestinations()[0].ToAddresses).toStrictEqual([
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
  })

  // Rule 3
  describe('combined send mode: saved without a send mode', () => {
    useCombinedSendMode()

    it('defaults to combined mode when the step has no sendMode', async () => {
      delete $.step.parameters.sendMode
      $.step.parameters.destinationEmail = 'a@open.gov.sg,b@open.gov.sg'

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(sesEmails).toHaveLength(1)
      expect(sentDestinations()[0].ToAddresses).toHaveLength(2)
    })
  })

  // Rule 4
  describe('SES routing via ses_enabled flag', () => {
    it('does not flip to SES when configured attachments are all filtered out', async () => {
      // ses_enabled is on and ses_attachments_enabled is off. Attachments are
      // configured, but filtering strips them all. The transport must stay on
      // Postman rather than flip to SES on the now-empty attachment list.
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

    it('stays on Postman when a retry strips a supported attachment', async () => {
      await setLdFlags({ ses_enabled: true, ses_attachments_enabled: false })
      $.step.parameters.destinationEmail = 'a@open.gov.sg'
      $.step.parameters.attachments = ['s3:my-bucket:abcd/f.pdf']
      getLastExecutionStep.mockResolvedValue(
        ExecutionStep.fromJson(
          {
            status: 'failure',
            errorDetails: {
              name: 'Password-protected attachment(s)',
              solution: 'error error',
            },
            dataOut: null,
          },
          { skipValidation: true },
        ),
      )

      await expect(sendTransactionalEmail.run!($)).rejects.toThrow(
        PartialStepError,
      )

      expect(sesEmails).toHaveLength(0)
      expect($.http.post).toHaveBeenCalledOnce()
      const [[, sentForm]] = httpPost.mock.calls
      expect((sentForm as FormData).getBuffer().toString()).not.toContain(
        'filename=',
      )
    })
  })

  // Rule 5
  describe('attachments from another pipe', () => {
    const attachmentId = `s3:${COMMON_S3_BUCKET}:submission-id/file.pdf`

    const s3CommandNames = () =>
      mocks.answerS3Command.mock.calls.map(([{ commandName }]) => commandName)

    const headObjectAnswer = (flowId: string) => ({
      $metadata: {},
      ContentLength: 3,
      ETag: '"etag"',
      Metadata: { flowid: flowId },
    })

    beforeEach(async () => {
      const actual =
        await vi.importActual<typeof import('@/helpers/s3')>('@/helpers/s3')

      mocks.headObjectFromS3Id.mockImplementation(actual.headObjectFromS3Id)
      $.step.parameters.attachments = [attachmentId]
    })

    it("loads an attachment stored for the step's own pipe", async () => {
      mocks.answerS3Command
        .mockResolvedValueOnce(headObjectAnswer($.flow.id))
        .mockResolvedValueOnce({
          $metadata: {},
          Body: sdkStreamMixin(Readable.from([Buffer.from('pdf')])),
        })

      await expect(sendTransactionalEmail.run!($)).resolves.not.toThrow()

      expect(s3CommandNames()).toStrictEqual([
        'HeadObjectCommand',
        'GetObjectCommand',
      ])
      expect($.http.post).toHaveBeenCalledOnce()
    })

    it('rejects an attachment stored for another pipe without reading or sending it', async () => {
      mocks.answerS3Command.mockResolvedValueOnce(
        headObjectAnswer('another-flow-id'),
      )

      await expect(sendTransactionalEmail.run!($)).rejects.toThrow(
        'S3 metadata mismatch',
      )

      expect(s3CommandNames()).toStrictEqual(['HeadObjectCommand'])
      expect($.http.post).not.toHaveBeenCalled()
      expect(sesEmails).toHaveLength(0)
    })
  })

  // Rule 7
  describe('test run attachments', () => {
    it.each([
      {
        label: 'a password-protected attachment error',
        errorDetails: {
          name: 'Password-protected attachment(s)',
          solution: 'error error',
        },
      },
      {
        label: 'an unsupported attachment file type error',
        errorDetails: {
          name: 'Unsupported attachment file type',
          solution: 'error error',
        },
      },
      {
        label: 'a resend without attachments retry',
        errorDetails: {
          name: 'Blacklisted recipient email',
          solution: 'error error',
          partialRetry: {
            buttonMessage:
              'Resend to blacklisted recipients without attachments',
          },
        },
      },
    ])(
      'keeps every attachment when the previous test run failed with $label',
      async ({ errorDetails }) => {
        $.execution.testRun = true
        getLastExecutionStep.mockResolvedValue(
          ExecutionStep.fromJson(
            {
              status: 'failure',
              errorDetails,
              dataOut: {
                status: ['BLACKLISTED'],
                recipient: ['tester@open.gov.sg'],
              },
            },
            { skipValidation: true },
          ),
        )

        await expect(
          sendTransactionalEmail.testRun!($, {}),
        ).resolves.not.toThrow()

        expect($.http.post).toHaveBeenCalledOnce()
        const [[, sentForm]] = httpPost.mock.calls
        const sentBody = (sentForm as FormData).getBuffer().toString()
        expect(sentBody).toContain('filename="file 1.txt"')
        expect(sentBody).toContain('filename="file-2.png"')
      },
    )
  })
})

// Rule 3
const { transformStepParameters, getLatestStepVersion } = stepTransformer

const legacyParameters = {
  destinationEmail: 'a@open.gov.sg',
  subject: 'Hi',
  body: '<p>Hello</p>',
  senderName: 'HR',
}

describe('addLegacySendMode', () => {
  it('pins steps without a send mode to individual', () => {
    expect(addLegacySendMode(legacyParameters)).toStrictEqual({
      ...legacyParameters,
      sendMode: 'individual',
    })
  })

  it('is idempotent: an existing send mode is left alone', () => {
    const combined = { ...legacyParameters, sendMode: 'combined' }
    expect(addLegacySendMode(combined)).toBe(combined)
  })
})

describe('stepTransformer for sendTransactionalEmail', () => {
  it('reports version 2 as the latest', () => {
    expect(getLatestStepVersion('sendTransactionalEmail')).toBe(2)
  })

  it('migrates a v1 step to individual mode', () => {
    const result = transformStepParameters(
      'sendTransactionalEmail',
      legacyParameters,
      1,
    )

    expect(result.sendMode).toBe('individual')
  })

  it('leaves a v2 step without a send mode untouched so the schema default applies', () => {
    const result = transformStepParameters(
      'sendTransactionalEmail',
      legacyParameters,
      2,
    )

    expect(result.sendMode).toBeUndefined()
  })
})

describe('postman transactional email schema', () => {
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

  // Rule 3
  describe('sendMode', () => {
    it('defaults to combined when the key is absent', () => {
      const result = transactionalEmailSchema.safeParse(validPayload)
      assert(result.success === true)
      expect(result.data.sendMode).toBe('combined')
    })

    it.each(['combined', 'individual'])('accepts %s', (sendMode) => {
      validPayload.sendMode = sendMode
      const result = transactionalEmailSchema.safeParse(validPayload)
      assert(result.success === true)
      expect(result.data.sendMode).toBe(sendMode)
    })

    it('rejects an unknown value', () => {
      validPayload.sendMode = 'bcc'
      const result = transactionalEmailSchema.safeParse(validPayload)
      expect(result.success).toBe(false)
    })
  })

  // Rule 6
  it('collapses whitespace (incl. newlines) in the sender name', () => {
    // Newlines can't appear in an email header. Collapsing them to spaces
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
})
