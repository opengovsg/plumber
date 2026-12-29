import type { IApp } from '@plumber/types'

import actions from './actions'

const app: IApp = {
  name: 'Formatter',
  key: 'formatter',
  description: 'Format dates and text, like 3 days later or all uppercase',
  iconUrl: '{BASE_URL}/apps/formatter/assets/favicon.svg',
  authDocUrl: 'https://guide.plumber.gov.sg/user-guides/actions/formatter',
  baseUrl: '',
  apiBaseUrl: '',
  primaryColor: '000000',
  actions,
  category: 'process_data',
}

export default app
