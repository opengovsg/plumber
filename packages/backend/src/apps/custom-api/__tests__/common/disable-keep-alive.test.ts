import http from 'http'
import https from 'https'

import { IGlobalVariable } from '@plumber/types'
import { InternalAxiosRequestConfig } from 'axios'
import { describe, expect, it } from 'vitest'

import disableKeepAlive from '../../common/disable-keep-alive'

// The wire test covers HTTP sockets. A local TLS listener would need a committed private key.
describe('disableKeepAlive', () => {
  it('sends HTTP and HTTPS requests through agents that never reuse sockets', async () => {
    const requestConfig = await disableKeepAlive(
      {} as IGlobalVariable,
      {} as InternalAxiosRequestConfig,
    )

    expect(requestConfig.httpAgent).toBeInstanceOf(http.Agent)
    expect(requestConfig.httpsAgent).toBeInstanceOf(https.Agent)

    for (const agent of [requestConfig.httpAgent, requestConfig.httpsAgent]) {
      expect(agent.keepAlive).toBe(false)
      expect(agent.maxSockets).toBe(Infinity)
    }
  })
})
