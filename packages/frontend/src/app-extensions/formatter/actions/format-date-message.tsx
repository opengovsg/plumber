import { z } from 'zod'

import type { CheckStepMessageExtensionProps } from '@/app-extensions/types'
import { truncateConditionLabel } from '@/components/FlowStepGroup/helpers/truncateConditionLabel'
import GuidingMessage, {
  MAX_VALUE_LENGTH,
  MessageValue,
} from '@/components/FlowStepTestController/GuidingMessage'

const dataInSchema = z.object({
  transformId: z.literal('formatDateTime'),
  // "now" ignores the value to change, so there is no before and after.
  dateTimeFormat: z.string().refine((format) => format !== 'now'),
  valueToTransform: z.string(),
  formatDateTimeToFormat: z.string(),
})

const dataOutSchema = z.object({ result: z.string() })

/** Matches the day, month and year tokens of a Luxon format. */
const DATE_TOKEN_REGEX = /[dLy]/

const FormatDateMessage = ({
  executionStep,
}: CheckStepMessageExtensionProps): JSX.Element | null => {
  const dataIn = dataInSchema.safeParse(executionStep.dataIn)
  const dataOut = dataOutSchema.safeParse(executionStep.dataOut)

  if (!dataIn.success || !dataOut.success) {
    return null
  }

  const before = dataIn.data.valueToTransform.trim()
  const { result } = dataOut.data

  const after = (
    <MessageValue>
      {truncateConditionLabel(result, MAX_VALUE_LENGTH)}
    </MessageValue>
  )

  return (
    <GuidingMessage>
      {before === result ? (
        <>The test value {after} is already in this format.</>
      ) : (
        <>
          Plumber changed the test value{' '}
          <MessageValue>
            {truncateConditionLabel(before, MAX_VALUE_LENGTH)}
          </MessageValue>{' '}
          to {after}.
        </>
      )}{' '}
      You can use this{' '}
      {DATE_TOKEN_REGEX.test(dataIn.data.formatDateTimeToFormat)
        ? 'date'
        : 'time'}{' '}
      in later steps.
    </GuidingMessage>
  )
}

export default FormatDateMessage
