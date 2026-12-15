import type { IApp } from '@plumber/types'

import actions from './actions'
import auth from './auth'
import beforeRequest from './common/before-request'
import requestErrorHandler from './common/request-error-handler'
import queue from './queue'

const app: IApp = {
  name: 'SMS by Postman',
  key: 'postman-sms',
  description: 'Send an SMS with gov.sg sender ID',
  iconUrl: '{BASE_URL}/apps/postman-sms/assets/favicon.svg',
  beforeRequest,
  requestErrorHandler,
  authDocUrl: 'https://guide.plumber.gov.sg/user-guides/actions/sms-by-postman',
  baseUrl: '',
  apiBaseUrl: '', // Populated in beforeRequest
  primaryColor: '000000',
  auth,
  actions,
  queue,
  category: 'send_message',
}

export default app
