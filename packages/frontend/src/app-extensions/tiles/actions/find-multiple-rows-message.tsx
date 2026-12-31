import { z } from 'zod'

import LookupClause from '@/app-extensions/common/LookupClause'
import RowCount from '@/app-extensions/common/RowCount'
import type { CheckStepMessageExtensionProps } from '@/app-extensions/types'
import GuidingMessage from '@/components/FlowStepTestController/GuidingMessage'

import { tileLookupParametersSchema } from '../schemas'
import TileName from '../TileName'

const dataOutSchema = z.object({
  rowsFound: z.number(),
  data: z.object({
    columns: z.array(z.object({ id: z.string(), name: z.string() })),
  }),
})

const FindMultipleRowsMessage = ({
  step,
  executionStep,
}: CheckStepMessageExtensionProps): JSX.Element | null => {
  const dataIn = tileLookupParametersSchema.safeParse(executionStep.dataIn)
  const dataOut = dataOutSchema.safeParse(executionStep.dataOut)

  if (!dataIn.success || !dataOut.success) {
    return null
  }

  const { tableId, filters } = dataIn.data

  const {
    rowsFound,
    data: { columns },
  } = dataOut.data

  const tile = <TileName stepId={step.id} tableId={tableId} />

  const lookup = (
    <LookupClause
      filters={filters.map(({ columnId, ...filter }) => ({
        ...filter,
        column: columns.find(({ id }) => id === columnId)?.name,
      }))}
      equalsVerb="equals"
      meetVerb={rowsFound === 1 ? 'meets' : 'meet'}
    />
  )

  if (rowsFound === 0) {
    return (
      <GuidingMessage>
        Plumber searched for rows in {tile}
        {lookup}. No rows matched.
      </GuidingMessage>
    )
  }

  return (
    <GuidingMessage>
      Plumber found <RowCount count={rowsFound} /> from {tile}
      {lookup}. You can use {rowsFound === 1 ? 'this row' : 'these rows'} in
      later steps.
    </GuidingMessage>
  )
}

export default FindMultipleRowsMessage
