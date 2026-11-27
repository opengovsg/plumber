import type { IGlobalVariable } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { makeHttpError } from '@/../test/utils/make-http-error'
import RetriableError from '@/errors/retriable-error'
import StepError from '@/errors/step'

import WorkbookSession from '../../common/workbook-session'

const mocks = vi.hoisted(() => ({
  getSessionIdFromRedis:
    vi.fn<
      (typeof import('../../common/workbook-session/redis'))['getSessionIdFromRedis']
    >(),
  setSessionIdInRedis:
    vi.fn<
      (typeof import('../../common/workbook-session/redis'))['setSessionIdInRedis']
    >(),
  clearSessionIdFromRedis:
    vi.fn<
      (typeof import('../../common/workbook-session/redis'))['clearSessionIdFromRedis']
    >(),
  validateCanAccessFile:
    vi.fn<
      (typeof import('../../common/file-privacy'))['validateCanAccessFile']
    >(),
  validateFileSharedWithFlow:
    vi.fn<
      (typeof import('../../common/flow-shared-files'))['validateFileSharedWithFlow']
    >(),
}))

vi.mock(import('../../common/workbook-session/redis'), () => ({
  getSessionIdFromRedis: mocks.getSessionIdFromRedis,
  setSessionIdInRedis: mocks.setSessionIdInRedis,
  clearSessionIdFromRedis: mocks.clearSessionIdFromRedis,
}))

vi.mock(import('../../common/file-privacy'), () => ({
  validateCanAccessFile: mocks.validateCanAccessFile,
}))

vi.mock(import('../../common/flow-shared-files'), () => ({
  validateFileSharedWithFlow: mocks.validateFileSharedWithFlow,
}))

vi.mock(import('../../common/auth-data'), () => ({
  extractAuthDataWithPlumberFolder: () => ({
    tenantKey: 'tenant',
    folderId: 'FOLDER',
  }),
}))

vi.mock(import('@/config/app-env-vars/m365'), () => ({
  getM365TenantInfo: () => ({ sharePointSiteId: 'site-id' }),
}))

const makeGlobalVariable = (): IGlobalVariable =>
  fromPartial<IGlobalVariable>({
    user: { email: 'tester@open.gov.sg' },
    flow: { id: 'flow-id' },
    step: { id: 'step-id' },
    execution: { id: 'execution-id' },
    http: {
      request: vi.fn<IGlobalVariable['http']['request']>(),
      post: vi.fn<IGlobalVariable['http']['post']>(),
    },
  })

describe(WorkbookSession, () => {
  let $: IGlobalVariable

  beforeEach(() => {
    vi.resetAllMocks()
    $ = makeGlobalVariable()
    mocks.getSessionIdFromRedis.mockResolvedValue('session-id')
  })

  describe('acquire', () => {
    it('rejects a file not shared with the pipe before any Graph call', async () => {
      const notShared = new StepError({
        name: 'This file is not shared with this pipe.',
        solution:
          'Ask the pipe owner to select this file in this step, then try again.',
        kind: 'config',
      })

      mocks.validateFileSharedWithFlow.mockRejectedValue(notShared)

      await expect(WorkbookSession.acquire($, 'file-id')).rejects.toBe(
        notShared,
      )
      expect(mocks.validateFileSharedWithFlow).toHaveBeenCalledWith(
        $,
        'file-id',
      )
      expect(mocks.validateCanAccessFile).not.toHaveBeenCalled()
      expect($.http.post).not.toHaveBeenCalled()
      expect(mocks.getSessionIdFromRedis).not.toHaveBeenCalled()
    })

    it('converts a createSession HttpError to a StepError with its cause', async () => {
      mocks.getSessionIdFromRedis.mockResolvedValue(null)

      const httpError = makeHttpError({
        status: 501,
        data: { error: { code: 'FileCorruptTryRepair' } },
      })

      vi.mocked($.http.post).mockRejectedValue(httpError)

      const error = await WorkbookSession.acquire($, 'file-id').catch(
        (error_: unknown) => error_,
      )

      expect(error).toBeInstanceOf(StepError)
      expect(error).toMatchObject({ kind: 'config', cause: httpError })
    })

    it('rethrows a non-HttpError from createSession unchanged', async () => {
      mocks.getSessionIdFromRedis.mockResolvedValue(null)

      const retriableError = new RetriableError({
        error: 'Encountered HTTP 503 from MS',
        delayInMs: 'default',
        delayType: 'step',
        kind: 'internal',
      })

      vi.mocked($.http.post).mockRejectedValue(retriableError)

      await expect(WorkbookSession.acquire($, 'file-id')).rejects.toBe(
        retriableError,
      )
    })
  })

  describe('request', () => {
    it.each([
      { code: 'invalidSessionReCreatable', kind: 'third-party' },
      { code: 'invalidSessionUnsupportedWorkbook', kind: 'config' },
      { code: 'invalidSessionNotFound', kind: 'config' },
    ])(
      'retries and clears the session when Graph invalidates it with $code',
      async ({ code, kind }) => {
        vi.mocked($.http.request).mockRejectedValue(
          makeHttpError({
            status: 400,
            data: {
              error: {
                code: 'InvalidSession',
                innerError: { code },
              },
            },
          }),
        )
        const session = await WorkbookSession.acquire($, 'file-id')

        const error = await session
          .request('/tables', 'get')
          .catch((error_: unknown) => error_)

        expect(error).toBeInstanceOf(RetriableError)
        expect(error).toMatchObject({ kind })
        expect(mocks.clearSessionIdFromRedis).toHaveBeenCalledOnce()
      },
    )

    it('converts any other HttpError to a StepError with its cause', async () => {
      const httpError = makeHttpError({
        status: 404,
        data: { error: { code: 'itemNotFound' } },
      })

      vi.mocked($.http.request).mockRejectedValue(httpError)
      const session = await WorkbookSession.acquire($, 'file-id')

      const error = await session
        .request('/tables', 'get')
        .catch((error_: unknown) => error_)

      expect(error).toBeInstanceOf(StepError)
      expect(error).toMatchObject({ kind: 'config', cause: httpError })
      expect(mocks.clearSessionIdFromRedis).not.toHaveBeenCalled()
    })

    it('rethrows a non-HttpError unchanged', async () => {
      const stepError = new StepError({
        name: 'Excel request timed out',
        solution: 'solution',
        kind: 'config',
      })

      vi.mocked($.http.request).mockRejectedValue(stepError)
      const session = await WorkbookSession.acquire($, 'file-id')

      await expect(session.request('/tables', 'get')).rejects.toBe(stepError)
    })
  })
})
