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
    updatedRow: {
      label: 'Is row updated?',
    },
  }

  if (!dataOut.updatedRow) {
    return metadata
  }

  metadata.rowData = Object.create(null)

  for (const [key, datum] of Object.entries(dataOut.rowData)) {
    metadata.rowData[key] = {
      value: {
        type: 'text',
        label: datum.columnName,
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
//   updatedRow: true,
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
//   sheetRowNumber: 3
// }
