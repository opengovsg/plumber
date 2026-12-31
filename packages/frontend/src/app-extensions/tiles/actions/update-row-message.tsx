import type { IStep } from '@plumber/types'
import { useContext } from 'react'
import { z } from 'zod'

import type { CheckStepMessageExtensionProps } from '@/app-extensions/types'
import { truncateConditionLabel } from '@/components/FlowStepGroup/helpers/truncateConditionLabel'
import GuidingMessage, {
  MAX_VALUE_LENGTH,
  MessageValue,
} from '@/components/FlowStepTestController/GuidingMessage'
import { StepsToDisplayContext } from '@/contexts/StepsToDisplay'

import { tileParametersSchema } from '../schemas'
import TileName from '../TileName'

/** Matches a row ID that is one variable and nothing else. */
const SINGLE_VARIABLE_REGEX = /^\s*\{\{step\.([0-9a-f-]{36})\.[^{}]+\}\}\s*$/i

const dataOutSchema = z.discriminatedUnion('updated', [
  z.object({ updated: z.literal(false) }),
  z.object({ updated: z.literal(true), rowId: z.string() }),
])

// IMPORTANT: read `step.parameters`, not `dataIn`. `dataIn` holds resolved
// values, so it no longer says which step the row ID came from.
const getSourceStepId = (step: IStep): string | null => {
  const rowId = step.parameters?.rowId

  return typeof rowId === 'string'
    ? (SINGLE_VARIABLE_REGEX.exec(rowId)?.[1] ?? null)
    : null
}

const UpdateRowMessage = ({
  step,
  executionStep,
}: CheckStepMessageExtensionProps): JSX.Element | null => {
  const { stepIdToOrder } = useContext(StepsToDisplayContext)
  const dataIn = tileParametersSchema.safeParse(executionStep.dataIn)
  const dataOut = dataOutSchema.safeParse(executionStep.dataOut)

  if (!dataIn.success || !dataOut.success) {
    return null
  }

  const tile = <TileName stepId={step.id} tableId={dataIn.data.tableId} />

  if (dataOut.data.updated === false) {
    return (
      <GuidingMessage>
        Plumber did not find a row to update in {tile}. No changes were made.
      </GuidingMessage>
    )
  }

  const sourceStepNumber = stepIdToOrder[getSourceStepId(step) ?? '']

  return (
    <GuidingMessage>
      Plumber updated row{' '}
      <MessageValue>
        {truncateConditionLabel(dataOut.data.rowId, MAX_VALUE_LENGTH)}
      </MessageValue>
      {sourceStepNumber && ` from step ${sourceStepNumber}`} in {tile}. Check
      the tile to see the change.
    </GuidingMessage>
  )
}

export default UpdateRowMessage
