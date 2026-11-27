import type { IGlobalVariable } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import type { InternalAxiosRequestConfig } from 'axios'
import { describe, expect, it, vi } from 'vitest'

import addHeaders from '../../common/add-headers'

const buildGlobalVariable = (configuredUrl: string): IGlobalVariable =>
  fromPartial<IGlobalVariable>({
    auth: {
      set: vi.fn<IGlobalVariable['auth']['set']>(),
      data: { headers: { Authorization: 'Bearer sk-live-secret' } },
    },
    step: {
      id: 'herp-derp',
      appKey: 'custom-api',
      key: 'httpRequest',
      position: 1,
      parameters: { url: configuredUrl },
      version: 1,
    },
  })

const buildRequestConfig = (baseURL: string): InternalAxiosRequestConfig =>
  fromPartial<InternalAxiosRequestConfig>({
    baseURL,
    headers: { set: vi.fn<InternalAxiosRequestConfig['headers']['set']>() },
  })

describe(addHeaders, () => {
  it('forwards the connection auth header when the redirect stays on the configured origin', async () => {
    const $ = buildGlobalVariable('https://api.example.com/original-path')
    // Same origin, different path: mirrors the second, redirect-following
    // request that actions/http-request/index.ts issues through $.http.
    const requestConfig = buildRequestConfig('https://api.example.com')

    await addHeaders($, requestConfig)

    expect(requestConfig.headers.set).toHaveBeenCalledWith(
      'Authorization',
      'Bearer sk-live-secret',
    )
  })

  it('strips the connection auth header when the redirect target is a different origin', async () => {
    const $ = buildGlobalVariable('https://api.example.com/original-path')
    // Redirect target lands on an attacker-controlled host.
    const requestConfig = buildRequestConfig('https://evil.attacker.com')

    await addHeaders($, requestConfig)

    expect(requestConfig.headers.set).not.toHaveBeenCalledWith(
      'Authorization',
      'Bearer sk-live-secret',
    )
    expect(requestConfig.headers.set).toHaveBeenCalledWith(
      'Content-Type',
      'application/json',
      false,
    )
  })
})
