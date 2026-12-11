import type { IApp } from '@plumber/types'

import actions from './actions'

const app: IApp = {
  name: 'AISAY',
  key: 'aisay',
  category: 'process_data',
  description: 'Extract data from invoices, statements and cheques',
  iconUrl: '{BASE_URL}/apps/aisay/assets/favicon.svg',
  authDocUrl: '',
  baseUrl: '',
  apiBaseUrl: '',
  primaryColor: '0059F7',
  actions,
}

export default app
