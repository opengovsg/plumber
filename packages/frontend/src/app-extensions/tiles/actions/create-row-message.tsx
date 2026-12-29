import type { CheckStepMessageExtensionProps } from '@/app-extensions/types'
import GuidingMessage from '@/components/FlowStepTestController/GuidingMessage'

import { tileParametersSchema } from '../schemas'
import TileName from '../TileName'

const CreateRowMessage = ({
  step,
  executionStep,
}: CheckStepMessageExtensionProps): JSX.Element | null => {
  const dataIn = tileParametersSchema.safeParse(executionStep.dataIn)

  if (!dataIn.success) {
    return null
  }

  return (
    <GuidingMessage>
      Plumber added a test row to{' '}
      <TileName stepId={step.id} tableId={dataIn.data.tableId} />. You can
      delete it from the tile after checking.
    </GuidingMessage>
  )
}

export default CreateRowMessage
