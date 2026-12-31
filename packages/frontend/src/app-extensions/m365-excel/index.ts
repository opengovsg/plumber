import type { FrontEndAppExtension } from '@/app-extensions/types'

import CreateTableRowMessage from './actions/create-table-row-message'
import GetTableRowMessage from './actions/get-table-row-message'
import GetTableRowsMessage from './actions/get-table-rows-message'
import UpdateTableRowMessage from './actions/update-table-row-message'

const extensions = {
  'm365-excel-createTableRow': {
    CheckStepMessage: CreateTableRowMessage,
  },
  'm365-excel-updateTableRow': {
    CheckStepMessage: UpdateTableRowMessage,
  },
  'm365-excel-getTableRow': {
    CheckStepMessage: GetTableRowMessage,
  },
  'm365-excel-getTableRows': {
    CheckStepMessage: GetTableRowsMessage,
  },
} satisfies Record<string, FrontEndAppExtension>

export default extensions
