import type { IDataOutMetadata, IExecutionStep } from '@plumber/types'

import { generateColumnNameMetadata } from '../../common/column-name-metadata'
import type { FindSingleRowOutput } from '../../types'

/**
 * Maps column ids to column names since there is a possibility that column names could be the same
 * and/or contains spaces
 */
const getDataOutMetadata = async (
  executionStep: IExecutionStep,
): Promise<IDataOutMetadata | null> => {
  const { dataOut } = executionStep

  if (!dataOut?.row || typeof dataOut.row !== 'object') {
    return null
  }

  const metadata: IDataOutMetadata = {
    rowId: {
      label: 'Row ID',
      type: 'tile_row_id',
      order: 2,
    },
    rowsFound: {
      label: 'Rows found',
      order: 1,
    },
  }

  const rowData = (dataOut as unknown as FindSingleRowOutput).row

  if (!rowData) {
    return null
  }

  const columnNameMetadata = await generateColumnNameMetadata(rowData)

  return { ...metadata, ...columnNameMetadata }
}

export default getDataOutMetadata
