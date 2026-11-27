import type {
  ServiceInputTypes,
  ServiceOutputTypes,
} from '@aws-sdk/client-sesv2'
import type { AwsCredentialIdentity } from '@aws-sdk/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { formatFromAddress } from '../ses-email-helper'

// Same contract as backend-archive's answeringS3Client, for the SES client.
type SesAnswer = (command: {
  input: ServiceInputTypes
}) => Promise<ServiceOutputTypes>

const mocks = vi.hoisted(() => ({
  answerSesCommand: vi.fn<SesAnswer>(),
  SESv2Client: vi.fn<(typeof import('@aws-sdk/client-sesv2'))['SESv2Client']>(),
  fromTemporaryCredentials: vi.fn<
    (typeof import('@aws-sdk/credential-providers'))['fromTemporaryCredentials']
  >(() => async () => ({
    accessKeyId: 'temporary-access-key',
    secretAccessKey: 'temporary-secret',
  })),
  getSuppressedEmails: vi.fn<
    (typeof import('@/models/email-suppression-entry'))['default']['getSuppressedEmails']
  >(async () => []),
  sesConfig: {
    fromAddress: 'admin@example.gov.sg',
    region: 'ap-southeast-1',
    roleArn: 'arn:aws:iam::123456789012:role/ses-sender',
    credentials: undefined as AwsCredentialIdentity | undefined,
  },
}))

vi.mock(import('@aws-sdk/client-sesv2'), async (importOriginal) => {
  const original = await importOriginal()

  // Builds a real client that answers each real command from the test instead of calling AWS.
  class AnsweringSesClient extends original.SESv2Client {
    constructor(...config: ConstructorParameters<typeof original.SESv2Client>) {
      super(...config)
      this.middlewareStack.add(
        () => async (command: { input: ServiceInputTypes }) => ({
          output: await mocks.answerSesCommand(command),
          response: {},
        }),
        {
          step: 'initialize',
          priority: 'high',
          name: 'answerSesCommandInTest',
        },
      )
    }
  }

  // IMPORTANT: a class implementation would get the mock's prototype and lose the client's methods.
  // oxlint-disable-next-line eslint/prefer-arrow-callback -- the source calls the mock with `new`, which an arrow function rejects.
  mocks.SESv2Client.mockImplementation(function buildSesClient(...config) {
    return new AnsweringSesClient(...config)
  })

  return { ...original, SESv2Client: mocks.SESv2Client }
})

vi.mock(import('@aws-sdk/credential-providers'), () => ({
  fromTemporaryCredentials: mocks.fromTemporaryCredentials,
}))

vi.mock(import('@/config/app'), () => ({
  default: {
    get ses() {
      return mocks.sesConfig
    },
  },
}))

vi.mock(import('@/models/email-suppression-entry'), () => ({
  default: { getSuppressedEmails: mocks.getSuppressedEmails },
}))

vi.mock(import('@/helpers/launch-darkly'), () => ({
  getLdFlagValue:
    vi.fn<(typeof import('@/helpers/launch-darkly'))['getLdFlagValue']>(),
}))

vi.mock(import('@/helpers/metrics'), () => ({
  incrementMetric:
    vi.fn<
      (name: string, tags?: Record<string, string>, value?: number) => void
    >(),
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: {
    info: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
    error: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
  },
}))

// getSesClient memoises its client, so every test needs a fresh module.
const importFresh = async () => {
  vi.resetModules()

  return import('../ses-email-helper')
}

describe(formatFromAddress, () => {
  it('leaves a simple display name unquoted', () => {
    expect(formatFromAddress('HR Department', 'info@plumber.gov.sg')).toBe(
      'HR Department <info@plumber.gov.sg>',
    )
  })

  it('quotes a display name containing a comma (the SES-breaking case)', () => {
    expect(formatFromAddress('Acme, Inc', 'info@plumber.gov.sg')).toBe(
      '"Acme, Inc" <info@plumber.gov.sg>',
    )
  })

  it('quotes other RFC 5322 specials (semicolon, colon, parens)', () => {
    expect(formatFromAddress('Dept; Unit', 'a@b.gov.sg')).toBe(
      '"Dept; Unit" <a@b.gov.sg>',
    )
    expect(formatFromAddress('Team (Ops)', 'a@b.gov.sg')).toBe(
      '"Team (Ops)" <a@b.gov.sg>',
    )
  })

  it('escapes embedded quotes and backslashes when quoting', () => {
    expect(formatFromAddress('A, "B" \\C', 'a@b.gov.sg')).toBe(
      '"A, \\"B\\" \\\\C" <a@b.gov.sg>',
    )
  })
})

describe('getSesClient', () => {
  beforeEach(() => {
    mocks.SESv2Client.mockClear()
    mocks.fromTemporaryCredentials.mockClear()
    mocks.sesConfig.region = 'ap-southeast-1'
    mocks.sesConfig.credentials = undefined
  })

  it('builds the client in the configured region', async () => {
    mocks.sesConfig.region = 'ap-southeast-2'

    const { getSesClient } = await importFresh()
    getSesClient()

    expect(mocks.SESv2Client).toHaveBeenCalledOnce()
    expect(mocks.SESv2Client.mock.calls[0][0]).toMatchObject({
      region: 'ap-southeast-2',
      credentials: mocks.fromTemporaryCredentials.mock.results[0].value,
    })
  })

  it('always assumes the configured role', async () => {
    const { getSesClient } = await importFresh()
    getSesClient()

    expect(mocks.fromTemporaryCredentials).toHaveBeenCalledWith(
      expect.objectContaining({
        params: {
          RoleArn: 'arn:aws:iam::123456789012:role/ses-sender',
          ExternalId: 'plumber-ses-access',
        },
      }),
    )
  })

  it('uses the explicit credentials as master credentials when configured', async () => {
    mocks.sesConfig.credentials = {
      accessKeyId: 'AKIAVAPT',
      secretAccessKey: 'vapt-secret',
    }

    const { getSesClient } = await importFresh()
    getSesClient()

    expect(mocks.fromTemporaryCredentials.mock.calls[0][0]).toMatchObject({
      masterCredentials: {
        accessKeyId: 'AKIAVAPT',
        secretAccessKey: 'vapt-secret',
      },
    })
  })

  // An undefined masterCredentials is what makes the SDK resolve the role via
  // the default provider chain (SSO locally, task role in ECS).
  it('leaves master credentials undefined when none are configured', async () => {
    const { getSesClient } = await importFresh()
    getSesClient()

    expect(mocks.fromTemporaryCredentials.mock.calls[0][0]).toHaveProperty(
      'masterCredentials',
      undefined,
    )
  })

  it('memoises the client across calls', async () => {
    const { getSesClient } = await importFresh()

    expect(getSesClient()).toBe(getSesClient())
    expect(mocks.SESv2Client).toHaveBeenCalledOnce()
  })
})

describe('sendEmailViaSes', () => {
  beforeEach(() => {
    mocks.answerSesCommand.mockReset()
    mocks.answerSesCommand.mockResolvedValue({ $metadata: {} })
    mocks.getSuppressedEmails.mockResolvedValue([])
    mocks.sesConfig.fromAddress = 'admin@example.gov.sg'
  })

  it('sends from the configured from address', async () => {
    mocks.sesConfig.fromAddress = 'noreply@agency.gov.sg'

    const { sendEmailViaSes } = await importFresh()
    await sendEmailViaSes({
      subject: 'Hello',
      body: '<p>Hi</p>',
      recipient: 'someone@agency.gov.sg',
    })

    expect(mocks.answerSesCommand).toHaveBeenCalledOnce()
    expect(mocks.answerSesCommand.mock.calls[0][0].input).toMatchObject({
      FromEmailAddress: 'Plumber <noreply@agency.gov.sg>',
    })
  })
})
