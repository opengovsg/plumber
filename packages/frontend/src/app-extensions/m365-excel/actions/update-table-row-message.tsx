import { z } from 'zod'

import LookupClause from '@/app-extensions/common/LookupClause'
import type { CheckStepMessageExtensionProps } from '@/app-extensions/types'
import GuidingMessage from '@/components/FlowStepTestController/GuidingMessage'

import { tableLookupParametersSchema } from '../schemas'
import TableName from '../TableName'

const dataOutSchema = z.object({ updatedRow: z.boolean() })

const UpdateTableRowMessage = ({
  step,
  executionStep,
}: CheckStepMessageExtensionProps): JSX.Element | null => {
  const dataIn = tableLookupParametersSchema.safeParse(executionStep.dataIn)
  const dataOut = dataOutSchema.safeParse(executionStep.dataOut)

  if (!dataIn.success || !dataOut.success) {
    return null
  }

  const { fileId, tableId, filters } = dataIn.data

  const table = <TableName stepId={step.id} fileId={fileId} tableId={tableId} />

  if (!dataOut.data.updatedRow) {
    return (
      <GuidingMessage>
        Plumber did not find a row to update in {table}. No changes were made.
      </GuidingMessage>
    )
  }

  // "The row" needs a condition after it, and a value of only spaces has none.
  const isRowDescribed =
    filters.length > 1 ||
    filters.some(({ value }) => value === '' || value.trim() !== '')

  return (
    <GuidingMessage>
      Plumber updated {isRowDescribed ? 'the' : 'a'} row
      <LookupClause filters={filters} equalsVerb="was" meetVerb="met" /> in{' '}
      {table}. Check the file to see the change.
    </GuidingMessage>
  )
}

export default UpdateTableRowMessage
