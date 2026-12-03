import type { IExecutionStep, IJSONObject, ISubstep } from '@plumber/types'

import { GLOBAL_VARIABLE_REGEX } from '@/components/RichTextEditor/utils'
import type { EditorStep } from '@/graphql/editor-flow'

const FORMSG_FIELD_PATH_PREFIX = 'fields.'

interface VariableReference {
  stepId: string
  path: string
}

const parseVariableReference = (
  placeholder: string,
): VariableReference | null => {
  // Table variables carry a `|<hex>` modifier that is not part of the path.
  const [reference] = placeholder.slice(2, -2).split('|')
  const [prefix, stepId, ...pathSegments] = reference.split('.')

  if (prefix !== 'step' || !stepId || pathSegments.length === 0) {
    return null
  }

  return { stepId, path: pathSegments.join('.') }
}

const CHILDREN_KEY_PREFIX = 'childrenbirthrecords'

/**
 * Whether a `fields` key belongs to a question the form still has.
 *
 * MyInfo children answers are keyed `childrenbirthrecords_<parentFieldId>_...`.
 * Only the parent appears in the form schema. Mirrors the backend's
 * `getChildrenFieldKey`.
 */
const isCurrentFormsgField = (formFieldIds: string[], fieldKey: string) => {
  const [prefix, parentFieldId] = fieldKey.split('_')

  const questionId =
    prefix === CHILDREN_KEY_PREFIX && parentFieldId ? parentFieldId : fieldKey

  return formFieldIds.includes(questionId)
}

/**
 * Whether a reference points at a FormSG question that was deleted from the form.
 *
 * `formFieldIds` lists every question the form had when the step was last
 * tested, so an absent ID proves deletion. dataOut cannot prove it, because
 * submissions omit questions hidden by logic or left unanswered.
 */
const isDeletedFormsgField = (
  executionStep: IExecutionStep,
  path: string,
): boolean => {
  const formFieldIds = executionStep.metadata?.formFieldIds

  if (!formFieldIds || !path.startsWith(FORMSG_FIELD_PATH_PREFIX)) {
    return false
  }

  const [fieldKey] = path.slice(FORMSG_FIELD_PATH_PREFIX.length).split('.')

  if (!fieldKey) {
    return false
  }

  return !isCurrentFormsgField(formFieldIds, fieldKey)
}

export const hasMissingStepReference = (
  obj: IJSONObject,
  priorExecutionSteps: Map<string, IExecutionStep>,
) => {
  let hasMissing = false

  const traverse = (value: any) => {
    if (!value || hasMissing) {
      return
    }

    if (typeof value === 'string') {
      const regex = new RegExp(GLOBAL_VARIABLE_REGEX)
      let match

      while ((match = regex.exec(value)) !== null) {
        const reference = parseVariableReference(match[1])

        if (!reference) {
          continue
        }

        const executionStep = priorExecutionSteps.get(reference.stepId)

        if (
          !executionStep ||
          isDeletedFormsgField(executionStep, reference.path)
        ) {
          hasMissing = true

          return
        }
      }
    } else if (Array.isArray(value)) {
      value.forEach(traverse)
    } else if (value && typeof value === 'object') {
      Object.values(value).forEach(traverse)
    }
  }

  traverse(obj)

  return hasMissing
}

export const validateStepParams = (
  step: EditorStep,
  testExecutionSteps: IExecutionStep[],
  substeps: ISubstep[],
) => {
  const testResult = testExecutionSteps.find((ts) => ts.stepId === step.id)

  if (!testResult) {
    return {
      shouldTestStepAgain: false,
      isTestSuccessful: testResult,
    }
  }

  /**
   * FOR BACKWARD COMPATIBILITY
   * old UI allowed users to change events without changing the app
   * which resulted in additional parameters being stored in the step parameters.
   * we need to filter out these additional parameters to avoid validation errors.
   */
  const stepArgs = substeps.find((s) => s.key === 'setUpAction')?.arguments
  const stepParamKeys = stepArgs?.map((arg) => arg.key) || []

  const filteredParams = Object.fromEntries(
    Object.entries(step.parameters).filter(([key]) =>
      stepParamKeys.includes(key),
    ),
  )

  const shouldTestStepAgain = hasMissingStepReference(
    filteredParams,
    new Map(
      testExecutionSteps
        .filter((ts) => ts.step.position < step.position)
        .map((ts) => [ts.stepId, ts]),
    ),
  )

  return {
    shouldTestStepAgain,
    isTestSuccessful: testResult.status === 'success',
  }
}
