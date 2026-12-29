import { z } from 'zod'

import LookupClause from '@/app-extensions/common/LookupClause'
import type { CheckStepMessageExtensionProps } from '@/app-extensions/types'
import GuidingMessage, {
  MessageValue,
} from '@/components/FlowStepTestController/GuidingMessage'

import { tileLookupParametersSchema } from '../schemas'
import TileName from '../TileName'

const dataInSchema = tileLookupParametersSchema.extend({
  // Tiles treats any non-empty value as true, including the string "false".
  returnLastRow: z.coerce.boolean().default(false),
})

const dataOutSchema = z.object({ rowsFound: z.number() })

const columnLabelsSchema = z
  .object({ row: z.record(z.string(), z.object({ label: z.string() })) })
  .catch({ row: {} })

const FindSingleRowMessage = ({
  step,
  executionStep,
}: CheckStepMessageExtensionProps): JSX.Element | null => {
  const dataIn = dataInSchema.safeParse(executionStep.dataIn)
  const dataOut = dataOutSchema.safeParse(executionStep.dataOut)

  if (!dataIn.success || !dataOut.success) {
    return null
  }

  const { tableId, filters, returnLastRow } = dataIn.data
  const columns = columnLabelsSchema.parse(executionStep.dataOutMetadata).row

  return (
    <GuidingMessage>
      Plumber searched for the{' '}
      <MessageValue>{returnLastRow ? 'newest' : 'oldest'}</MessageValue> row in{' '}
      <TileName stepId={step.id} tableId={tableId} />
      <LookupClause
        filters={filters.map(({ columnId, ...filter }) => ({
          ...filter,
          column: columns[columnId]?.label,
        }))}
        equalsVerb="is"
        meetVerb="meets"
      />
      .{dataOut.data.rowsFound === 0 && ' No rows matched.'}
    </GuidingMessage>
  )
}

export default FindSingleRowMessage
