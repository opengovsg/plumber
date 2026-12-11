import type { IApp } from '@plumber/types'

import actions from './actions'

const app: IApp = {
  name: 'Delay',
  key: 'delay',
  description: 'Wait a set time or until a date before the next step',
  iconUrl: '{BASE_URL}/apps/delay/assets/favicon.svg',
  authDocUrl: 'https://automatisch.io/docs/apps/delay/connection',
  baseUrl: '',
  apiBaseUrl: '',
  primaryColor: '001F52',
  actions,
  category: 'control_flow',
}

export default app
