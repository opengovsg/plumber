import type { IGlobalVariable } from '@plumber/types'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import logger from '@/helpers/logger'

import app from '../../..'
import { makeHttpError } from '../../../../../test/utils/make-http-error'
import getCaseDetailsAction from '../../actions/get-case-details'

const mocks = vi.hoisted(() => ({
  putObject: vi.fn<(typeof import('@/helpers/s3'))['putObject']>(),
}))

vi.mock(import('@/helpers/s3'), async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/helpers/s3')>()

  return {
    ...actual,
    COMMON_S3_BUCKET: 'common-bucket',
    MAX_FILE_SIZE: 1024 * 1024, // 1MB, small enough to test the size guard
    putObject: mocks.putObject,
  }
})

const MOCK_CASE_UUID = 'Aa1Bb2Cc3Dd4Ee5Ff6Gg7H'
const MOCK_CASE_REF = '261007-00001'
const MOCK_EXECUTION_ID = 'execution-id-123'
const MOCK_ATTACHMENT_UUID = 'attach-uuid-1'
const MOCK_ATTACHMENT_NAME = 'invoice.pdf'

describe('get case details', () => {
  let $: IGlobalVariable
  let httpGet: ReturnType<typeof vi.fn>

  beforeEach(() => {
    mocks.putObject.mockReset()

    httpGet = vi.fn<
      (path: string) => Promise<
        | {
            data: {
              traceId: string
              data: {
                fields: { 'A/B': string }
                attachments: {
                  'attach-uuid-1': {
                    name: string
                    mimeType: string
                    size: number
                  }
                }
              }
            }
          }
        | { data: Buffer<ArrayBuffer> }
      >
    >(async (path: string) => {
      if (path === '/cases/:caseUuid') {
        return {
          data: {
            traceId: 'trace-1',
            data: {
              fields: {
                'A/B': 'value',
              },
              attachments: {
                [MOCK_ATTACHMENT_UUID]: {
                  name: MOCK_ATTACHMENT_NAME,
                  mimeType: 'application/octet-stream',
                  size: 12,
                },
              },
            },
          },
        }
      }

      if (path === '/cases/:caseUuid/attachments/:attachmentUuid') {
        return {
          data: Buffer.from('file-content'),
        }
      }

      throw new Error(`Unexpected path: ${path}`)
    })

    mocks.putObject.mockResolvedValue(
      `s3:common-bucket:${MOCK_EXECUTION_ID}/gathersg/${MOCK_CASE_UUID}/${MOCK_ATTACHMENT_UUID}/${MOCK_ATTACHMENT_NAME}`,
    )

    $ = {
      app,
      auth: {
        set: vi.fn<IGlobalVariable['auth']['set']>(),
        data: { apiKey: 'sample-api-key' },
      },
      execution: {
        id: MOCK_EXECUTION_ID,
      },
      flow: {
        id: 'flow-id-123',
      },
      step: {
        id: 'step-id-123',
        appKey: 'gathersg',
        position: 2,
        parameters: {
          caseUuid: MOCK_CASE_UUID,
        },
      },
      http: {
        get: httpGet,
        post: vi.fn(async () => {
          throw new Error('search should not run for a case uuid')
        }),
      } as unknown as IGlobalVariable['http'],
      setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
    } as unknown as IGlobalVariable
  })

  it('downloads attachment, uploads to s3, and stores s3Id', async () => {
    await getCaseDetailsAction.run!($)

    expect(httpGet).toHaveBeenCalledWith('/cases/:caseUuid', {
      urlPathParams: { caseUuid: MOCK_CASE_UUID },
    })
    expect(httpGet).toHaveBeenCalledWith(
      '/cases/:caseUuid/attachments/:attachmentUuid',
      {
        responseType: 'arraybuffer',
        urlPathParams: {
          caseUuid: MOCK_CASE_UUID,
          attachmentUuid: MOCK_ATTACHMENT_UUID,
        },
      },
    )

    expect(mocks.putObject).toHaveBeenCalledWith({
      bucket: 'common-bucket',
      objectKey: `${MOCK_EXECUTION_ID}/gathersg/${MOCK_CASE_UUID}/${MOCK_ATTACHMENT_UUID}/${MOCK_ATTACHMENT_NAME}`,
      body: Buffer.from('file-content'),
      metadata: {
        flowId: 'flow-id-123',
        stepId: 'step-id-123',
        executionId: MOCK_EXECUTION_ID,
        caseUuid: MOCK_CASE_UUID,
        attachmentUuid: MOCK_ATTACHMENT_UUID,
      },
    })

    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
        traceId: 'trace-1',
        data: {
          fields: {
            __HEX_ENCODED__412f42: 'value',
          },
          attachments: [
            {
              attachmentUuid: MOCK_ATTACHMENT_UUID,
              name: MOCK_ATTACHMENT_NAME,
              mimeType: 'application/octet-stream',
              size: 12,
              s3Id: `s3:common-bucket:${MOCK_EXECUTION_ID}/gathersg/${MOCK_CASE_UUID}/${MOCK_ATTACHMENT_UUID}/${MOCK_ATTACHMENT_NAME}`,
            },
          ],
        },
      },
    })
  })

  it('skips upload when there are no attachments', async () => {
    httpGet.mockImplementationOnce(async () => ({
      data: {
        traceId: 'trace-1',
        data: {
          fields: { name: 'value' },
        },
      },
    }))

    await getCaseDetailsAction.run!($)

    expect(mocks.putObject).not.toHaveBeenCalled()
    expect($.setActionItem).toHaveBeenCalledWith({
      raw: {
        traceId: 'trace-1',
        data: {
          fields: { name: 'value' },
          attachments: [],
        },
      },
    })
  })

  it('throws when attachment download fails', async () => {
    httpGet.mockImplementation(async (path: string) => {
      if (path === '/cases/:caseUuid') {
        return {
          data: {
            traceId: 'trace-1',
            data: {
              fields: { name: 'value' },
              attachments: {
                [MOCK_ATTACHMENT_UUID]: {
                  name: MOCK_ATTACHMENT_NAME,
                  mimeType: 'application/octet-stream',
                  size: 12,
                },
              },
            },
          },
        }
      }

      throw new Error('attachment download failed')
    })

    await expect(getCaseDetailsAction.run!($)).rejects.toThrow(
      'Failed to process attachment attach-uuid-1',
    )
  })

  it('throws when attachment exceeds maximum size', async () => {
    httpGet.mockImplementationOnce(async () => ({
      data: {
        traceId: 'trace-1',
        data: {
          fields: { name: 'value' },
          attachments: {
            [MOCK_ATTACHMENT_UUID]: {
              name: MOCK_ATTACHMENT_NAME,
              mimeType: 'application/octet-stream',
              size: 1024 * 1024 * 2, // 2MB, exceeds mocked MAX_FILE_SIZE of 1MB
            },
          },
        },
      },
    }))

    await expect(getCaseDetailsAction.run!($)).rejects.toThrow(
      'exceeds maximum size',
    )
    expect(mocks.putObject).not.toHaveBeenCalled()
  })

  it('routes each attachment uuid to the correct download call and stores both', async () => {
    const MOCK_ATTACHMENT_UUID_2 = 'attach-uuid-2'
    const MOCK_ATTACHMENT_NAME_2 = 'receipt.png'

    httpGet.mockImplementation(
      async (
        path: string,
        options?: { urlPathParams?: { attachmentUuid?: string } },
      ) => {
        if (path === '/cases/:caseUuid') {
          return {
            data: {
              traceId: 'trace-1',
              data: {
                fields: {},
                attachments: {
                  [MOCK_ATTACHMENT_UUID]: {
                    name: MOCK_ATTACHMENT_NAME,
                    mimeType: 'application/pdf',
                    size: 10,
                  },
                  [MOCK_ATTACHMENT_UUID_2]: {
                    name: MOCK_ATTACHMENT_NAME_2,
                    mimeType: 'image/png',
                    size: 20,
                  },
                },
              },
            },
          }
        }

        if (path === '/cases/:caseUuid/attachments/:attachmentUuid') {
          const uuid = options?.urlPathParams?.attachmentUuid

          return { data: Buffer.from(`content-${uuid}`) }
        }

        throw new Error(`Unexpected path: ${path}`)
      },
    )

    mocks.putObject
      .mockResolvedValueOnce(
        `s3:common-bucket:${MOCK_EXECUTION_ID}/gathersg/${MOCK_CASE_UUID}/${MOCK_ATTACHMENT_UUID}/${MOCK_ATTACHMENT_NAME}`,
      )
      .mockResolvedValueOnce(
        `s3:common-bucket:${MOCK_EXECUTION_ID}/gathersg/${MOCK_CASE_UUID}/${MOCK_ATTACHMENT_UUID_2}/${MOCK_ATTACHMENT_NAME_2}`,
      )

    await getCaseDetailsAction.run!($)

    expect(httpGet).toHaveBeenCalledWith(
      '/cases/:caseUuid/attachments/:attachmentUuid',
      expect.objectContaining({
        urlPathParams: expect.objectContaining({
          attachmentUuid: MOCK_ATTACHMENT_UUID,
        }),
      }),
    )
    expect(httpGet).toHaveBeenCalledWith(
      '/cases/:caseUuid/attachments/:attachmentUuid',
      expect.objectContaining({
        urlPathParams: expect.objectContaining({
          attachmentUuid: MOCK_ATTACHMENT_UUID_2,
        }),
      }),
    )

    const call = ($.setActionItem as ReturnType<typeof vi.fn>).mock.calls[0][0]
    const { attachments } = call.raw.data
    expect(attachments).toHaveLength(2)
    expect(
      attachments.find(
        (a: { attachmentUuid: string }) =>
          a.attachmentUuid === MOCK_ATTACHMENT_UUID,
      ),
    ).toMatchObject({
      attachmentUuid: MOCK_ATTACHMENT_UUID,
      name: MOCK_ATTACHMENT_NAME,
      mimeType: 'application/pdf',
    })
    expect(
      attachments.find(
        (a: { attachmentUuid: string }) =>
          a.attachmentUuid === MOCK_ATTACHMENT_UUID_2,
      ),
    ).toMatchObject({
      attachmentUuid: MOCK_ATTACHMENT_UUID_2,
      name: MOCK_ATTACHMENT_NAME_2,
      mimeType: 'image/png',
    })
  })

  it('skips search when the value is a case uuid', async () => {
    await getCaseDetailsAction.run!($)

    expect($.http.post).not.toHaveBeenCalled()
    expect(httpGet).toHaveBeenCalledWith('/cases/:caseUuid', {
      urlPathParams: { caseUuid: MOCK_CASE_UUID },
    })
  })

  it('searches by case ref and loads that case uuid', async () => {
    const httpPost = vi.fn<
      () => Promise<{ data: { total: number; data: { uuid: string }[] } }>
    >(async () => ({
      data: {
        total: 1,
        data: [{ uuid: MOCK_CASE_UUID }],
      },
    }))

    $.http.post = httpPost as unknown as typeof $.http.post
    $.step.parameters.caseUuid = MOCK_CASE_REF

    await getCaseDetailsAction.run!($)

    expect(httpPost).toHaveBeenCalledWith('/cases/search', {
      caseRefs: [MOCK_CASE_REF],
      page: 1,
      size: 10,
    })
    expect(httpGet).toHaveBeenCalledWith('/cases/:caseUuid', {
      urlPathParams: { caseUuid: MOCK_CASE_UUID },
    })
  })

  it('throws when a case ref matches more than one case', async () => {
    $.http.post = vi.fn(async () => ({
      data: {
        data: [{ uuid: MOCK_CASE_UUID }, { uuid: 'abcdefghijklmnopqrstuv' }],
      },
    })) as unknown as typeof $.http.post
    $.step.parameters.caseUuid = MOCK_CASE_REF

    await expect(getCaseDetailsAction.run!($)).rejects.toThrow(
      'More than one case found for case ref 261007-00001',
    )
    expect(httpGet).not.toHaveBeenCalled()
  })

  it('throws when a case ref matches no case', async () => {
    $.http.post = vi.fn(async () => ({
      data: { data: [], total: 0 },
    })) as unknown as typeof $.http.post
    $.step.parameters.caseUuid = MOCK_CASE_REF

    await expect(getCaseDetailsAction.run!($)).rejects.toThrow(
      'No case found for case ref 261007-00001',
    )
    expect(httpGet).not.toHaveBeenCalled()
  })

  it('throws when the value is neither a case uuid nor a case ref', async () => {
    $.step.parameters.caseUuid = 'not-a-case'

    await expect(getCaseDetailsAction.run!($)).rejects.toThrow(
      'Please enter a valid case uuid or case ref',
    )
    expect(httpGet).not.toHaveBeenCalled()
  })

  describe('error kinds', () => {
    it('tags a 404 for the case as config and keeps its name', async () => {
      const error = makeHttpError({
        status: 404,
        data: { error: { code: 'RESOURCE_NOT_FOUND', message: 'Not found' } },
      })

      httpGet.mockRejectedValueOnce(error)

      await expect(getCaseDetailsAction.run!($)).rejects.toMatchObject({
        kind: 'config',
        cause: error,
        message: expect.stringContaining(
          `"name":"Invalid case uuid: ${MOCK_CASE_UUID}"`,
        ),
      })
    })

    it.each([
      ['an HTML body', '<html>Not Found</html>'],
      [
        'another Gather code',
        { error: { code: 'SOMETHING_ELSE', message: 'Not found' } },
      ],
    ])('tags a 404 with %s as internal', async (_label, data) => {
      const error = makeHttpError({ status: 404, data })
      httpGet.mockRejectedValueOnce(error)

      await expect(getCaseDetailsAction.run!($)).rejects.toMatchObject({
        kind: 'internal',
        cause: error,
      })
    })

    it('tags a 403 UNAUTHORIZED for the case as config', async () => {
      httpGet.mockRejectedValueOnce(
        makeHttpError({
          status: 403,
          data: { error: { code: 'UNAUTHORIZED', message: 'Forbidden' } },
        }),
      )

      await expect(getCaseDetailsAction.run!($)).rejects.toMatchObject({
        kind: 'config',
      })
    })

    it('tags a 504 for the case as third-party and keeps the cause', async () => {
      const error = makeHttpError({
        status: 504,
        data: '<html>Gateway Timeout</html>',
      })

      httpGet.mockRejectedValueOnce(error)

      await expect(getCaseDetailsAction.run!($)).rejects.toMatchObject({
        kind: 'third-party',
        cause: error,
      })
    })

    it('tags a case without fields as internal', async () => {
      httpGet.mockResolvedValueOnce({ data: { data: {} } })

      await expect(getCaseDetailsAction.run!($)).rejects.toMatchObject({
        kind: 'internal',
        message: expect.stringContaining('No data found for case'),
      })
    })

    it.each([
      ['empty', ''],
      ['malformed', 'not-a-case'],
    ])('tags a %s case identifier as config', async (_label, value) => {
      $.step.parameters.caseUuid = value

      await expect(getCaseDetailsAction.run!($)).rejects.toMatchObject({
        kind: 'config',
      })
    })

    it('tags an unexpected error as internal', async () => {
      httpGet.mockRejectedValueOnce(new Error('boom'))

      await expect(getCaseDetailsAction.run!($)).rejects.toMatchObject({
        kind: 'internal',
        message: expect.stringContaining("An error occurred: 'boom'"),
      })
    })

    it('logs only the error name and message when the action fails', async () => {
      const logError = vi.spyOn(logger, 'error').mockReturnValue(logger)
      onTestFinished(() => logError.mockRestore())
      httpGet.mockRejectedValueOnce(new Error('boom'))

      await expect(getCaseDetailsAction.run!($)).rejects.toThrow()

      const fields = {
        errorName: 'Error',
        errorMessage: 'boom',
        caseUuid: MOCK_CASE_UUID,
        stepId: $.step.id,
      }

      expect(logError).toHaveBeenCalledWith(
        `Failed to get case details for case ${MOCK_CASE_UUID}`,
        { event: 'gathersg-get-case-request-failed', ...fields },
      )
      expect(logError).toHaveBeenCalledWith(
        `Failed to get case details for case ${MOCK_CASE_UUID}`,
        { event: 'gathersg-get-case-details-failed', ...fields },
      )
    })
  })
})
