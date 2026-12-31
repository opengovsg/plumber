import { z } from 'zod'

import LookupClause from '@/app-extensions/common/LookupClause'
import type { CheckStepMessageExtensionProps } from '@/app-extensions/types'
import GuidingMessage from '@/components/FlowStepTestController/GuidingMessage'

import { tableLookupParametersSchema } from '../schemas'
import TableName from '../TableName'

const dataOutSchema = z.object({ foundRow: z.boolean() })

const GetTableRowMessage = ({
  step,
  executionStep,
}: CheckStepMessageExtensionProps): JSX.Element | null => {
  const dataIn = tableLookupParametersSchema.safeParse(executionStep.dataIn)
  const dataOut = dataOutSchema.safeParse(executionStep.dataOut)

  if (!dataIn.success || !dataOut.success) {
    return null
  }

  const { fileId, tableId, filters } = dataIn.data

  return (
    <GuidingMessage>
      Plumber searched for the first row from{' '}
      <TableName stepId={step.id} fileId={fileId} tableId={tableId} />
      <LookupClause filters={filters} equalsVerb="is" meetVerb="meets" />.
      {!dataOut.data.foundRow && ' No rows matched.'}
    </GuidingMessage>
  )
}

export default GetTableRowMessage
