import type { CheckStepMessageExtensionProps } from '@/app-extensions/types'
import GuidingMessage from '@/components/FlowStepTestController/GuidingMessage'

import { tableParametersSchema } from '../schemas'
import TableName from '../TableName'

const CreateTableRowMessage = ({
  step,
  executionStep,
}: CheckStepMessageExtensionProps): JSX.Element | null => {
  const dataIn = tableParametersSchema.safeParse(executionStep.dataIn)

  if (!dataIn.success) {
    return null
  }

  return (
    <GuidingMessage>
      Plumber added a test row to{' '}
      <TableName stepId={step.id} {...dataIn.data} />. You can delete it from
      the file after checking.
    </GuidingMessage>
  )
}

export default CreateTableRowMessage
