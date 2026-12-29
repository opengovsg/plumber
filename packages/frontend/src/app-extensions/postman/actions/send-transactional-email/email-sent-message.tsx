import { z } from 'zod'

import type { CheckStepMessageExtensionProps } from '@/app-extensions/types'
import { truncateConditionLabel } from '@/components/FlowStepGroup/helpers/truncateConditionLabel'
import GuidingMessage, {
  MAX_VALUE_LENGTH,
  MessageValue,
} from '@/components/FlowStepTestController/GuidingMessage'

const dataOutSchema = z.object({
  recipient: z.array(z.string()).nonempty(),
  cc: z.array(z.string()).catch([]),
})

const EmailSentMessage = ({
  executionStep,
}: CheckStepMessageExtensionProps): JSX.Element | null => {
  const dataOut = dataOutSchema.safeParse(executionStep.dataOut)

  if (!dataOut.success) {
    return null
  }

  const { recipient, cc } = dataOut.data

  const addresses = new Set(
    [...recipient, ...cc].map((address) => address.toLowerCase()),
  )

  const othersCount = addresses.size - 1

  return (
    <GuidingMessage>
      Plumber sent a test email to{' '}
      <MessageValue>
        {truncateConditionLabel(recipient[0], MAX_VALUE_LENGTH)}
      </MessageValue>
      {othersCount > 0 &&
        ` and ${othersCount} ${othersCount === 1 ? 'other' : 'others'}`}
      . Check {othersCount > 0 ? 'those inboxes' : 'that inbox'} to see how it
      looks.
    </GuidingMessage>
  )
}

export default EmailSentMessage
