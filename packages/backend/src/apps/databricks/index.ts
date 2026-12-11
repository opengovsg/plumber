import type { IApp } from '@plumber/types'

import actions from './actions'
import auth from './auth'
import dynamicData from './dynamic-data'

const app: IApp = {
  name: 'Databricks',
  key: 'databricks',
  description: 'Send data to Databricks for analysis',
  iconUrl: '{BASE_URL}/apps/databricks/assets/favicon.svg',
  authDocUrl: '',
  auth,
  isNewApp: true,
  beforeRequest: [],
  baseUrl: '',
  apiBaseUrl: '',
  primaryColor: '0059F7',
  actions,
  dynamicData,
  category: 'store_find_data',
}

export default app
