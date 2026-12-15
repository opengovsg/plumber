import type { IApp } from '@plumber/types'

import actions from './actions'
import auth from './auth'
import queue from './queue'

const app: IApp = {
  name: 'Pair',
  key: 'pair',
  description: 'Use AI to summarise, sort or check text and images',
  iconUrl: '{BASE_URL}/apps/pair/assets/favicon.svg',
  authDocUrl: '',
  baseUrl: '',
  apiBaseUrl: '',
  primaryColor: '',
  auth,
  actions,
  queue,
  category: 'process_data',
  isNewApp: true,
}

export default app
