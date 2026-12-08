import http from 'http'
import https from 'https'

import { TBeforeRequest } from '@plumber/types'

// Keeps sockets that user-built requests touched out of the pool other tenants and apps reuse.
// IMPORTANT: leave maxSockets unset. With a finite limit, Node reuses sockets for queued requests.
const httpAgent = new http.Agent({ keepAlive: false })
const httpsAgent = new https.Agent({ keepAlive: false })

const disableKeepAlive: TBeforeRequest = async (_$, requestConfig) => {
  requestConfig.httpAgent = httpAgent
  requestConfig.httpsAgent = httpsAgent

  return requestConfig
}

export default disableKeepAlive
