import type { IGlobalVariable } from '@plumber/types'
import { APICallError } from 'ai'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import StepError from '@/errors/step'
import { generateObjectResult } from '@/test/generate-object-result'

const mocks = vi.hoisted(() => ({
  setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
  generateObject: vi.fn<(typeof import('ai'))['generateObject']>(),
  getImageContent:
    vi.fn<
      (typeof import('@/apps/pair/common/get-image-content'))['getImageContent']
    >(),
  logError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
}))

vi.mock(import('@/helpers/logger'), () => ({
  default: { error: mocks.logError },
}))

vi.mock(import('@/helpers/pair'), () => ({
  imageModel: {},
  structuredOutputProviderOptions: {},
}))

vi.mock(import('ai'), async (importOriginal) => ({
  ...(await importOriginal()),
  generateObject: mocks.generateObject,
}))

vi.mock(import('@/apps/pair/common/get-image-content'), () => ({
  getImageContent: mocks.getImageContent,
}))

import processImageAction from '@/apps/pair/actions/process-image'

const responseFields = [
  {
    fieldName: 'Signature present',
    description: 'Whether the image contains a handwritten signature',
  },
  {
    fieldName: 'Document type',
    description: 'Type of document in the image',
  },
]

describe('Process image action', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    $ = {
      user: { email: 'user@open.gov.sg' },
      flow: { id: 'flow-id' },
      step: {
        id: 'step-id',
        appKey: 'pair',
        key: processImageAction.key,
        parameters: {},
      },
      execution: { id: 'execution-id', testRun: false },
      setActionItem: mocks.setActionItem,
    } as unknown as IGlobalVariable
  })

  afterEach(() => {
    vi.clearAllMocks()
  })

  it('fails by default when no image is provided', async () => {
    $.step.parameters = {
      image: [],
      responseFields,
    }

    await expect(processImageAction.run!($)).rejects.toSatisfy(
      (error) => error instanceof StepError && error.kind === 'config',
    )
    expect(mocks.generateObject).not.toHaveBeenCalled()
    expect(mocks.getImageContent).not.toHaveBeenCalled()
  })

  it('fails when continueIfNoFile is false and no image is provided', async () => {
    $.step.parameters = {
      image: [''],
      continueIfNoFile: false,
      responseFields,
    }

    await expect(processImageAction.run!($)).rejects.toSatisfy(
      (error) => error instanceof StepError && error.kind === 'config',
    )
    expect(mocks.generateObject).not.toHaveBeenCalled()
  })

  it('continues with blank outputs when continueIfNoFile is true and no image is provided', async () => {
    $.step.parameters = {
      image: [],
      continueIfNoFile: true,
      responseFields,
    }

    await processImageAction.run!($)

    expect(mocks.generateObject).not.toHaveBeenCalled()
    expect(mocks.getImageContent).not.toHaveBeenCalled()
    expect(mocks.setActionItem).toHaveBeenCalledWith({
      raw: {
        Signature_present: '',
        Document_type: '',
      },
    })
  })

  it('continues with blank outputs when continueIfNoFile is true and the image value is blank', async () => {
    $.step.parameters = {
      image: [''],
      continueIfNoFile: true,
      responseFields,
    }

    await processImageAction.run!($)

    expect(mocks.generateObject).not.toHaveBeenCalled()
    expect(mocks.setActionItem).toHaveBeenCalledWith({
      raw: {
        Signature_present: '',
        Document_type: '',
      },
    })
  })

  it('still processes the image when continueIfNoFile is true and an image is provided', async () => {
    mocks.getImageContent.mockResolvedValue([{ type: 'image', image: 'data' }])
    mocks.generateObject.mockResolvedValue(
      generateObjectResult({
        Signature_present: 'yes',
        Document_type: 'invoice',
      }),
    )

    $.step.parameters = {
      image: ['s3-id-123'],
      continueIfNoFile: true,
      responseFields,
    }

    await processImageAction.run!($)

    expect(mocks.getImageContent).toHaveBeenCalledWith('s3-id-123', 'flow-id')
    expect(mocks.generateObject).toHaveBeenCalled()
    expect(mocks.setActionItem).toHaveBeenCalledWith({
      raw: {
        Signature_present: 'yes',
        Document_type: 'invoice',
      },
    })
  })

  it('surfaces a clear error when Bedrock rejects an oversized image', async () => {
    mocks.getImageContent.mockResolvedValue([{ type: 'image', image: 'data' }])
    mocks.generateObject.mockRejectedValue(
      new APICallError({
        message: 'image exceeds 5 MB maximum: 5899164 bytes > 5242880 bytes',
        url: 'https://bedrock-runtime.ap-southeast-1.amazonaws.com/model/claude/invoke',
        requestBodyValues: {},
        statusCode: 400,
      }),
    )

    $.step.parameters = {
      image: ['s3-id-123'],
      responseFields,
    }

    await expect(processImageAction.run!($)).rejects.toSatisfy(
      (error) =>
        error instanceof StepError &&
        /Image is too large/.test(error.message) &&
        error.kind === 'config',
    )
  })

  it('hides the raw model message for other API call errors', async () => {
    mocks.getImageContent.mockResolvedValue([{ type: 'image', image: 'data' }])
    mocks.generateObject.mockRejectedValue(
      new APICallError({
        message: 'Too many requests, please wait before trying again.',
        url: 'https://bedrock-runtime.ap-southeast-1.amazonaws.com/model/claude/invoke',
        requestBodyValues: {},
        statusCode: 429,
      }),
    )

    $.step.parameters = {
      image: ['s3-id-123'],
      responseFields,
    }

    await expect(processImageAction.run!($)).rejects.toSatisfy(
      (error: StepError) => {
        expect(error).toBeInstanceOf(StepError)
        expect(error.message).not.toMatch(/Too many requests/)
        expect(error.message).toMatch(/Failed to process image/)
        expect(error.kind).toBe('internal')

        return true
      },
    )
  })

  it('throws a third-party StepError when Bedrock fails', async () => {
    mocks.getImageContent.mockResolvedValue([{ type: 'image', image: 'data' }])
    mocks.generateObject.mockRejectedValue(
      new APICallError({
        message: 'Internal server error',
        url: 'https://bedrock-runtime.ap-southeast-1.amazonaws.com/model/claude/invoke',
        requestBodyValues: {},
        statusCode: 500,
      }),
    )

    $.step.parameters = {
      image: ['s3-id-123'],
      responseFields,
    }

    await expect(processImageAction.run!($)).rejects.toSatisfy(
      (error) =>
        error instanceof StepError &&
        /Failed to process image/.test(error.message) &&
        error.kind === 'third-party',
    )
  })

  it('logs the model error without its request body', async () => {
    mocks.getImageContent.mockResolvedValue([{ type: 'image', image: 'data' }])
    mocks.generateObject.mockRejectedValue(
      new APICallError({
        message: 'Output blocked by content filtering policy',
        url: 'https://bedrock-runtime.ap-southeast-1.amazonaws.com/model/claude/invoke',
        requestBodyValues: { messages: [{ role: 'user', content: 'secret' }] },
        statusCode: 400,
      }),
    )

    $.step.parameters = {
      image: ['s3-id-123'],
      responseFields,
    }

    await expect(processImageAction.run!($)).rejects.toBeInstanceOf(StepError)
    expect(mocks.logError).toHaveBeenCalledWith('Failed to process image', {
      errorName: 'AI_APICallError',
      errorMessage: 'Output blocked by content filtering policy',
      statusCode: 400,
      flowId: 'flow-id',
      executionId: 'execution-id',
      stepId: 'step-id',
      userId: 'user@open.gov.sg',
      s3Id: 's3-id-123',
    })
  })

  it('throws an internal StepError for an unknown error', async () => {
    mocks.getImageContent.mockRejectedValue(new Error('boom'))

    $.step.parameters = {
      image: ['s3-id-123'],
      responseFields,
    }

    await expect(processImageAction.run!($)).rejects.toSatisfy(
      (error) =>
        error instanceof StepError &&
        /Failed to process image/.test(error.message) &&
        error.kind === 'internal',
    )
  })

  it('rethrows a StepError from reading the image unchanged', async () => {
    const stepError = new StepError({
      name: 'png files are not supported',
      solution: 'Use another file.',
      kind: 'config',
    })

    mocks.getImageContent.mockRejectedValue(stepError)

    $.step.parameters = {
      image: ['s3-id-123'],
      responseFields,
    }

    await expect(processImageAction.run!($)).rejects.toBe(stepError)
    expect(mocks.generateObject).not.toHaveBeenCalled()
  })
})
