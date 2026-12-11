import type { IApp } from '@plumber/types'

import actions from './actions'
import dynamicData from './dynamic-data'
import queue from './queue'

const app: IApp = {
  name: 'Tiles',
  key: 'tiles',
  description: "Create, find or update rows in Plumber's spreadsheet",
  iconUrl: '{BASE_URL}/apps/tiles/assets/favicon.svg',
  authDocUrl: '',
  baseUrl: '',
  apiBaseUrl: '',
  primaryColor: '',
  actions,
  dynamicData,
  queue,
  category: 'store_find_data',
}

export default app
