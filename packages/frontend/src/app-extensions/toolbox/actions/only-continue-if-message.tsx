import { useContext } from 'react'
import { z } from 'zod'

import type { CheckStepMessageExtensionProps } from '@/app-extensions/types'
import { isStepInsideIfThenBlock } from '@/components/Editor/helpers/steps-utils'
import GuidingMessage, {
  MessageValue,
} from '@/components/FlowStepTestController/GuidingMessage'
import { StepsToDisplayContext } from '@/contexts/StepsToDisplay'

import { useConditionCopy } from './useConditionCopy'

const dataOutSchema = z.object({ result: z.boolean() })

const OnlyContinueIfMessage = ({
  step,
  executionStep,
}: CheckStepMessageExtensionProps): JSX.Element | null => {
  const { condition, dataSource } = useConditionCopy(step)

  const { actionStepsToDisplay, groupingActions } = useContext(
    StepsToDisplayContext,
  )

  const dataOut = dataOutSchema.safeParse(executionStep.dataOut)

  if (!dataOut.success) {
    return null
  }

  const { result } = dataOut.data

  // IMPORTANT: inside an If branch, the pipe skips only the rest of the branch
  // and runs the steps after it.
  const isInsideBranch = isStepInsideIfThenBlock(
    step,
    actionStepsToDisplay,
    groupingActions ?? new Set<string>(),
  )

  const stopLabel = isInsideBranch
    ? 'Would skip the rest of this branch'
    : 'Would stop here'

  return (
    <GuidingMessage
      outcome={{
        label: result ? 'Would continue to later steps' : stopLabel,
        isPositive: result,
      }}
    >
      Later steps {isInsideBranch && 'in this branch '}only run if{' '}
      {condition ? (
        <MessageValue>{condition}</MessageValue>
      ) : (
        'these conditions are met'
      )}
      . {dataSource} {result ? 'meets' : 'does not meet'}{' '}
      {condition ? 'this condition' : 'them'}.
    </GuidingMessage>
  )
}

export default OnlyContinueIfMessage
