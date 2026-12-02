import { IApp } from '@plumber/types'

import actions from './actions'

const app: IApp = {
  name: 'Delay',
  key: 'delay',
  description: 'Steps only run after a set time or a fixed date later',
  iconUrl: '{BASE_URL}/apps/delay/assets/favicon.svg',
  authDocUrl: 'https://automatisch.io/docs/apps/delay/connection',
  baseUrl: '',
  apiBaseUrl: '',
  primaryColor: '001F52',
  actions,
  category: 'others',
}

export default app
