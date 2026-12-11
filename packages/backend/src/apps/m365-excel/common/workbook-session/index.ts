import type { IGlobalVariable } from '@plumber/types'
import type { AxiosRequestConfig, AxiosResponse } from 'axios'

import { getM365TenantInfo } from '@/config/app-env-vars/m365'
import type { M365TenantInfo } from '@/config/app-env-vars/m365'
import HttpError from '@/errors/http'
import RetriableError from '@/errors/retriable-error'
import StepError from '@/errors/step'
import logger from '@/helpers/logger'

import { extractAuthDataWithPlumberFolder } from '../auth-data'
import { validateCanAccessFile } from '../file-privacy'
import { validateFileSharedWithFlow } from '../flow-shared-files'
import {
  rethrowHttpErrorAsStepError,
  toStepError,
} from '../graph-api-http-error'
import { tryParseGraphApiError } from '../parse-graph-api-error'
import {
  clearSessionIdFromRedis,
  getSessionIdFromRedis,
  setSessionIdInRedis,
} from './redis'

// Only the user's own workbook causes these, so recreating the session cannot fix them.
const CONFIG_SESSION_ERROR_CODES: ReadonlySet<string> = new Set([
  'invalidSessionNotFound',
  'invalidSessionUnsupportedWorkbook',
])

const refreshSessionId = async (
  tenant: M365TenantInfo,
  fileId: string,
  $: IGlobalVariable,
): Promise<string> => {
  const createSessionResponse = await $.http
    .post<{ id: string }>(
      `/v1.0/sites/:sharePointSiteId/drive/items/:fileId/workbook/createSession`,
      {
        persistChanges: true,
      },
      {
        urlPathParams: {
          fileId,
          sharePointSiteId: tenant.sharePointSiteId,
        },
      },
    )
    .catch(rethrowHttpErrorAsStepError)

  const sessionId = createSessionResponse.data.id

  await setSessionIdInRedis(tenant, fileId, sessionId)

  return sessionId
}

/**
 * Helper class to ensure we use the same session ID for the same file.
 *
 * Operations to the same file are serialized by an explicit per-file Redis lock
 * (see `apps/m365-excel/common/file-lock.ts`), acquired by the execution path
 * (`processAction` / the batch worker) around each action's `run` / `runBatch`.
 * This class therefore just stores the session ID in Redis, keyed by the file
 * ID (no synchronization needed here).
 *
 * Previously that serialization was provided implicitly by BullMQ Pro's per-file
 * queue concurrency (`group.concurrency: 1`); the dedicated batch queue for
 * `createTableRow` broke that, so the lock now restores it across BOTH the
 * per-app and batch queues (and test runs).
 *
 * Note that we sync expiry times of the session ID keys in redis (see the
 * SESSION_ID_EXPIRY_SECONDS constant) to the same time period as Microsoft's
 * session inactivity timeout. This saves memory and prevents extraneous
 * retries from "session expired" errors.
 */
export default class WorkbookSession {
  private $: IGlobalVariable

  private tenant: M365TenantInfo
  private fileId: string
  private sessionId: string

  static async acquire(
    $: IGlobalVariable,
    fileId: string,
  ): Promise<WorkbookSession> {
    if (!$.user) {
      throw new StepError({
        name: 'Flow is missing an owner',
        solution:
          'This should not happen. Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
        kind: 'internal',
      })
    }

    const authData = extractAuthDataWithPlumberFolder($)

    await validateFileSharedWithFlow($, fileId)

    // We _always_ check against the server in case file sensitivity has changed
    // or it has been moved. This guards against things likes delayed actions
    // working on files whose sensitivity has been upgraded during the delay
    // period.
    await validateCanAccessFile($.user.email, authData, fileId, $.http)

    const tenant = getM365TenantInfo(authData.tenantKey)
    let sessionId = await getSessionIdFromRedis(tenant, fileId)

    if (!sessionId) {
      sessionId = await refreshSessionId(tenant, fileId, $)
    }

    return new WorkbookSession($, tenant, fileId, sessionId)
  }

  private constructor(
    $: IGlobalVariable,
    tenant: M365TenantInfo,
    fileId: string,
    sessionId: string,
  ) {
    this.$ = $
    this.fileId = fileId
    this.tenant = tenant
    this.sessionId = sessionId
  }

  public async request<T>(
    apiEndpoint: string,
    method: NonNullable<AxiosRequestConfig['method']>,
    config?: AxiosRequestConfig,
  ): Promise<AxiosResponse<T>> {
    try {
      const response = await this.$.http.request<T>({
        ...config,
        url: `/v1.0/sites/:sharePointSiteId/drive/items/:fileId/workbook${apiEndpoint}`,
        method,
        headers: {
          ...config?.headers,
          'workbook-session-id': this.sessionId,
        },
        urlPathParams: {
          fileId: this.fileId,
          sharePointSiteId: this.tenant.sharePointSiteId,
          ...config?.urlPathParams,
        },
      })

      return response
    } catch (error) {
      if (!(error instanceof HttpError)) {
        throw error
      }

      // Invalidate our current session if Graph API tells us that it's expired
      // or broken.
      //
      // https://learn.microsoft.com/en-us/graph/workbook-error-handling#required-second-level-error-codes
      //
      // Since we serialize writes to the same file, we can safely retry all
      // session-related errors.

      const graphApiInnerError = tryParseGraphApiError(error)?.innerError?.code

      if (
        !graphApiInnerError ||
        !graphApiInnerError.startsWith('invalidSession')
      ) {
        throw toStepError(error)
      }

      logger.warn('M365 Excel session was invalidated.', {
        event: 'm365-excel-session-invalidated',
        error: graphApiInnerError,
        flowId: this.$.flow?.id,
        stepId: this.$.step?.id,
        executionId: this.$.execution?.id,
      })

      await clearSessionIdFromRedis(this.tenant, this.fileId)

      throw new RetriableError({
        error: 'Excel session was invalidated',
        delayInMs: 'default',
        delayType: 'step',
        kind: CONFIG_SESSION_ERROR_CODES.has(graphApiInnerError)
          ? 'config'
          : 'third-party',
      })
    }
  }
}
