import type { IDataOutMetadata, IExecutionStep } from '@plumber/types'

import { dataOutSchema } from './schemas'

const getDataOutMetadata = async (
  executionStep: IExecutionStep,
): Promise<IDataOutMetadata | null> => {
  const { dataOut: rawDataOut } = executionStep

  if (!rawDataOut) {
    return null
  }

  const dataOut = dataOutSchema.parse(rawDataOut)

  const metadata: IDataOutMetadata = {
    foundRow: {
      label: 'Is row found?',
    },
  }

  if (!dataOut.foundRow) {
    return metadata
  }

  // hide column array from the output, its only used to order the row data
  metadata.columns =
    dataOut?.columns?.map((column) => ({
      type: 'text',
      label: column,
      isHidden: true,
    })) || []

  metadata.rowData = Object.create(null)

  for (const [key, datum] of Object.entries(dataOut.rowData)) {
    metadata.rowData[key] = {
      value: {
        type: 'text',
        label: datum.columnName,
        order: (dataOut?.columns?.indexOf(datum.columnName) ?? 0) + 1,
      },
      columnName: {
        isHidden: true,
      },
    }
  }

  metadata.sheetRowNumber = {
    type: 'text',
    label: 'Sheet row number',
  }

  return metadata
}

export default getDataOutMetadata

// Example dataOut:
// {
//   foundRow: true,
//   rowData: {
//     '4974656D': {
//       value: 'Chicken Biscuit',
//       columnName: 'Item',
//     },
//     '556E6974205072696365': {
//       columnName: 'Unit Price',
//       value: '5',
//     },
//   },
//   sheetRowNumber: 3,
//   columns: ['Item', 'Unit Price'],
// }
