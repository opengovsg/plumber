import type { IApp } from '@plumber/types'

import actions from './actions'
import auth from './auth'
import addHeaders from './common/add-headers'
import checkUrls from './common/check-urls'
import disableKeepAlive from './common/disable-keep-alive'
import stripFramingHeaders from './common/strip-framing-headers'

const app: IApp = {
  name: 'Custom API',
  key: 'custom-api',
  description: "Send or get data from another system's API",
  iconUrl: '{BASE_URL}/apps/custom-api/assets/favicon.svg',
  authDocUrl: '',
  // stripFramingHeaders runs after addHeaders so it also removes headers from the connection.
  beforeRequest: [checkUrls, addHeaders, stripFramingHeaders, disableKeepAlive],
  auth,
  baseUrl: '',
  apiBaseUrl: '',
  primaryColor: '0059F7',
  actions,
  category: 'connect_services',
}

export default app
