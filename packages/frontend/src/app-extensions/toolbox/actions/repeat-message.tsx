import { useContext } from 'react'
import { z } from 'zod'

import type { CheckStepMessageExtensionProps } from '@/app-extensions/types'
import { getForEachBlockPreviewParts } from '@/components/FlowStepGroup/helpers/getConditionBlockPreview'
import { truncateConditionLabel } from '@/components/FlowStepGroup/helpers/truncateConditionLabel'
import GuidingMessage, {
  MessageValue,
} from '@/components/FlowStepTestController/GuidingMessage'
import { EditorContext } from '@/contexts/Editor'
import { StepsToDisplayContext } from '@/contexts/StepsToDisplay'
import getStepName from '@/helpers/getStepName'

import { MAX_VALUE_LENGTH } from './useConditionCopy'

const dataOutSchema = z.object({ iterations: z.number() })

const RepeatMessage = ({
  step,
  executionStep,
}: CheckStepMessageExtensionProps): JSX.Element | null => {
  const { allApps, flow } = useContext(EditorContext)
  const { stepIdToOrder } = useContext(StepsToDisplayContext)

  const dataOut = dataOutSchema.safeParse(executionStep.dataOut)

  const listVariable = getForEachBlockPreviewParts(step.parameters).find(
    (part) => part.type === 'variable',
  )

  const sourceStepId = listVariable?.id.split('.')[1]
  const sourceStep = flow.steps.find(({ id }) => id === sourceStepId)

  if (!dataOut.success || !sourceStep) {
    return null
  }

  const { iterations } = dataOut.data
  const sourceNumber = stepIdToOrder[sourceStep.id] ?? sourceStep.position
  const { stepName } = getStepName(allApps, sourceStep, true)

  const source = (
    <MessageValue>
      step {sourceNumber}: {truncateConditionLabel(stepName, MAX_VALUE_LENGTH)}
    </MessageValue>
  )

  if (iterations === 0) {
    return (
      <GuidingMessage
        outcome={{ label: 'Would not repeat', isPositive: false }}
      >
        Steps in this block repeat for each row or item from {source}, but it
        found none. Update step {sourceNumber} and check it again, then check
        this step.
      </GuidingMessage>
    )
  }

  return (
    <GuidingMessage
      outcome={{
        label: `Would repeat ${iterations} ${iterations === 1 ? 'time' : 'times'}`,
        isPositive: true,
      }}
    >
      Steps in this block repeat for each row or item from {source}. When you
      check them, they use the first one as test data.
    </GuidingMessage>
  )
}

export default RepeatMessage
