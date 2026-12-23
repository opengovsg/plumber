import type { IDataOutMetadata, IExecutionStep } from '@plumber/types'

const getDataOutMetadata = async (
  executionStep: IExecutionStep,
): Promise<IDataOutMetadata | null> => {
  if (!executionStep.dataOut) {
    return null
  }

  return {
    result: { label: 'Formatted text' },
  }
}

export default getDataOutMetadata
