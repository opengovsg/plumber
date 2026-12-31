import type { FrontEndAppExtension } from '@/app-extensions/types'

import CreateRowMessage from './actions/create-row-message'
import FindMultipleRowsMessage from './actions/find-multiple-rows-message'
import FindSingleRowMessage from './actions/find-single-row-message'
import UpdateRowMessage from './actions/update-row-message'

const extensions = {
  'tiles-createTileRow': {
    CheckStepMessage: CreateRowMessage,
  },
  'tiles-updateSingleRow': {
    CheckStepMessage: UpdateRowMessage,
  },
  'tiles-findSingleRow': {
    CheckStepMessage: FindSingleRowMessage,
  },
  'tiles-findMultipleRows': {
    CheckStepMessage: FindMultipleRowsMessage,
  },
} satisfies Record<string, FrontEndAppExtension>

export default extensions
