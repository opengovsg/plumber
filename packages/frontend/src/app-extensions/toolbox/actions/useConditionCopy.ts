import type { IStep } from '@plumber/types'
import { useContext } from 'react'

import type { ConditionPreviewPart } from '@/components/FlowStepGroup/helpers/getConditionBlockPreview'
import { getConditionParts } from '@/components/FlowStepGroup/helpers/getConditionBlockPreview'
import { truncateConditionLabel } from '@/components/FlowStepGroup/helpers/truncateConditionLabel'
import { MAX_VALUE_LENGTH } from '@/components/FlowStepTestController/GuidingMessage'
import { EditorContext } from '@/contexts/Editor'
import { StepsToDisplayContext } from '@/contexts/StepsToDisplay'

interface ConditionCopy {
  /** Null when spelling the condition out would be too long or ambiguous. */
  condition: string | null
  /** The subject of the sentence that says whether the condition was met. */
  dataSource: string
}

export const useConditionCopy = (step: IStep): ConditionCopy => {
  const { testExecutionSteps, varInfoMap } = useContext(EditorContext)
  const { stepIdToOrder } = useContext(StepsToDisplayContext)

  // IMPORTANT: read `step.parameters`, not `dataIn`. `dataIn` holds resolved
  // values, so it no longer says which steps they came from.
  const conditions = getConditionParts(step.parameters)

  const partToText = (part: ConditionPreviewPart): string => {
    if (part.type === 'text' || part.type === 'emphasis') {
      return part.text
    }

    const text =
      part.type === 'variable'
        ? (varInfoMap.get(`{{${part.id}}}`)?.label ?? part.label)
        : part.text

    return truncateConditionLabel(text, MAX_VALUE_LENGTH)
  }

  const getCondition = (): string | null => {
    if (conditions.length !== 1) {
      return null
    }

    const [parts] = conditions
    const variables = parts.filter((part) => part.type === 'variable')
    const variableIds = new Set(variables.map(({ id }) => id))
    const variableLabels = new Set(variables.map(partToText))

    // Two steps can share a label, which would read as "Rows found is equal to
    // Rows found".
    if (variableLabels.size < variableIds.size) {
      return null
    }

    return parts.map(partToText).join('')
  }

  const getDataSource = (): string => {
    const sourceStepIds = new Set(
      conditions
        .flat()
        .flatMap((part) =>
          part.type === 'variable' ? [part.id.split('.')[1]] : [],
        ),
    )

    const [sourceStepId] = sourceStepIds
    const sourceStepNumber = stepIdToOrder[sourceStepId]

    if (sourceStepIds.size !== 1 || !sourceStepNumber) {
      return 'The current data'
    }

    const isMock = testExecutionSteps.find(
      (executionStep) => executionStep.stepId === sourceStepId,
    )?.metadata?.isMock

    return `The ${isMock ? 'mock ' : ''}data from step ${sourceStepNumber}`
  }

  return {
    condition: getCondition(),
    dataSource: getDataSource(),
  }
}
