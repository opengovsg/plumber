import { z } from 'zod'

import LookupClause from '@/app-extensions/common/LookupClause'
import RowCount from '@/app-extensions/common/RowCount'
import type { CheckStepMessageExtensionProps } from '@/app-extensions/types'
import GuidingMessage from '@/components/FlowStepTestController/GuidingMessage'

import { tableLookupParametersSchema } from '../schemas'
import TableName from '../TableName'

const dataOutSchema = z.object({ rowsFound: z.number() })

const GetTableRowsMessage = ({
  step,
  executionStep,
}: CheckStepMessageExtensionProps): JSX.Element | null => {
  const dataIn = tableLookupParametersSchema.safeParse(executionStep.dataIn)
  const dataOut = dataOutSchema.safeParse(executionStep.dataOut)

  if (!dataIn.success || !dataOut.success) {
    return null
  }

  const { fileId, tableId, filters } = dataIn.data
  const { rowsFound } = dataOut.data

  const table = <TableName stepId={step.id} fileId={fileId} tableId={tableId} />

  const lookup = (
    <LookupClause
      filters={filters}
      equalsVerb="is"
      meetVerb={rowsFound === 1 ? 'meets' : 'meet'}
    />
  )

  if (rowsFound === 0) {
    return (
      <GuidingMessage>
        Plumber searched for rows in {table}
        {lookup}. No rows matched.
      </GuidingMessage>
    )
  }

  return (
    <GuidingMessage>
      Plumber found <RowCount count={rowsFound} /> from {table}
      {lookup}.
    </GuidingMessage>
  )
}

export default GetTableRowsMessage
