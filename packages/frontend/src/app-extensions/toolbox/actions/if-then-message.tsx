import { z } from 'zod'

import type { CheckStepMessageExtensionProps } from '@/app-extensions/types'
import GuidingMessage, {
  MessageValue,
} from '@/components/FlowStepTestController/GuidingMessage'

import { useConditionCopy } from './useConditionCopy'

const dataOutSchema = z.object({ isConditionMet: z.boolean() })

const IfThenMessage = ({
  step,
  executionStep,
}: CheckStepMessageExtensionProps): JSX.Element | null => {
  const { condition, dataSource } = useConditionCopy(step)
  const dataOut = dataOutSchema.safeParse(executionStep.dataOut)

  if (!dataOut.success) {
    return null
  }

  const { isConditionMet } = dataOut.data

  return (
    <GuidingMessage
      outcome={{
        label: isConditionMet
          ? 'Would run this branch'
          : 'Would skip this branch',
        isPositive: isConditionMet,
      }}
    >
      Steps in this branch run if{' '}
      {condition ? (
        <MessageValue>{condition}</MessageValue>
      ) : (
        'its conditions are met'
      )}
      . {dataSource} {isConditionMet ? 'meets' : 'does not meet'}{' '}
      {condition ? 'this condition' : 'them'}.
    </GuidingMessage>
  )
}

export default IfThenMessage
