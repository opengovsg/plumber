import type { IApp } from '@plumber/types'

import actions from './actions'
import auth from './auth'
import addAuthHeader from './common/add-auth-header'
import requestErrorHandler from './common/request-error-handler'
import dynamicData from './dynamic-data'

const app: IApp = {
  name: 'LetterSG',
  key: 'lettersg',
  description: 'Issue a letter or certificate',
  iconUrl: '{BASE_URL}/apps/lettersg/assets/favicon.svg',
  authDocUrl: 'https://guide.plumber.gov.sg/user-guides/actions/lettersg',
  baseUrl: '',
  apiBaseUrl: '',
  primaryColor: '000000',
  requestErrorHandler,
  beforeRequest: [addAuthHeader],
  auth,
  actions,
  dynamicData,
  category: 'communication',
}

export default app
