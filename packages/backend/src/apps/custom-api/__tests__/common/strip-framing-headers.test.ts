import { IGlobalVariable } from '@plumber/types'
import { AxiosHeaders, InternalAxiosRequestConfig } from 'axios'
import { afterEach, describe, expect, it, vi } from 'vitest'

import logger from '@/helpers/logger'

import stripFramingHeaders from '../../common/strip-framing-headers'

const $ = {
  flow: { id: 'flow-id' },
  step: { id: 'step-id' },
  execution: { id: 'execution-id' },
} as unknown as IGlobalVariable

const buildRequestConfig = (
  headers: Record<string, string>,
): InternalAxiosRequestConfig => {
  const axiosHeaders = new AxiosHeaders()

  for (const [name, value] of Object.entries(headers)) {
    axiosHeaders.set(name, value)
  }

  return { headers: axiosHeaders } as InternalAxiosRequestConfig
}

describe('stripFramingHeaders', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('logs a warning naming the stripped headers', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger)

    const requestConfig = buildRequestConfig({
      Authorization: 'Bearer sk-live-secret',
      'Content-Length': '2',
      'Proxy-Authorization': 'Basic Zm9vOmJhcg==',
    })

    await stripFramingHeaders($, requestConfig)

    // toJSON() returns a null-prototype object, so spread it into a plain one for strict equality.
    expect({ ...requestConfig.headers.toJSON() }).toStrictEqual({
      Authorization: 'Bearer sk-live-secret',
    })
    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(warnSpy).toHaveBeenCalledWith(
      'Stripped framing headers from Custom API request',
      {
        event: 'custom-api-framing-headers-stripped',
        headerNames: ['content-length', 'proxy-authorization'],
        flowId: 'flow-id',
        stepId: 'step-id',
        executionId: 'execution-id',
      },
    )
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain('sk-live-secret')
    expect(JSON.stringify(warnSpy.mock.calls)).not.toContain('Zm9vOmJhcg')
  })

  it('does not log when there is nothing to strip', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => logger)

    await stripFramingHeaders($, buildRequestConfig({ Accept: '*/*' }))

    expect(warnSpy).not.toHaveBeenCalled()
  })
})
