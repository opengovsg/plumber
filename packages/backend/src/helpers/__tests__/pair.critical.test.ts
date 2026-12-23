/**
 * Business rules:
 * 1. In non-dev environments, we will use IAM roles to invoke the model.
 * 2. In local dev, it will pull the API key from the 1pw integration - `with-human-dev-env.mjs`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const taskRoleCredentialProvider =
    vi.fn<
      ReturnType<
        (typeof import('@aws-sdk/credential-providers'))['fromNodeProviderChain']
      >
    >()

  return {
    taskRoleCredentialProvider,
    createBedrockAnthropic:
      vi.fn<
        (typeof import('@ai-sdk/amazon-bedrock/anthropic'))['createBedrockAnthropic']
      >(),
    fromNodeProviderChain: vi.fn<
      (typeof import('@aws-sdk/credential-providers'))['fromNodeProviderChain']
    >(() => taskRoleCredentialProvider),
    appConfig: {
      isDev: false,
      bedrock: {
        region: 'ap-southeast-1',
        model: 'test-model',
        imageModel: 'test-image-model',
        fallbackModel: 'test-fallback-model',
        devApiKey: 'dev-api-key-from-1password' as string | undefined,
      },
    },
  }
})

vi.mock('@ai-sdk/amazon-bedrock/anthropic', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('@ai-sdk/amazon-bedrock/anthropic')>()

  mocks.createBedrockAnthropic.mockImplementation(
    original.createBedrockAnthropic,
  )

  return { ...original, createBedrockAnthropic: mocks.createBedrockAnthropic }
})

vi.mock('@aws-sdk/credential-providers', () => ({
  fromNodeProviderChain: mocks.fromNodeProviderChain,
}))

vi.mock('@/config/app', () => ({ default: mocks.appConfig }))

const loadProviderSettings = async (isDev: boolean): Promise<unknown> => {
  mocks.appConfig.isDev = isDev
  vi.resetModules()
  await import('../pair.js')

  return mocks.createBedrockAnthropic.mock.calls[0][0]
}

describe('Bedrock auth', () => {
  beforeEach(() => {
    mocks.createBedrockAnthropic.mockClear()
  })

  it('signs requests with the ECS task role in non-dev environments', async () => {
    await expect(loadProviderSettings(false)).resolves.toStrictEqual({
      region: 'ap-southeast-1',
      apiKey: '',
      credentialProvider: mocks.taskRoleCredentialProvider,
    })
  })

  it('uses the BEDROCK_API_KEY from 1Password in local dev', async () => {
    await expect(loadProviderSettings(true)).resolves.toStrictEqual({
      region: 'ap-southeast-1',
      apiKey: 'dev-api-key-from-1password',
    })
  })
})
