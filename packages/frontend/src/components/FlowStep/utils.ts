import type { EditorStep } from '@/graphql/editor-flow'
import { isIfThenStep } from '@/helpers/toolbox'

const findAdjacentSteps = (
  steps: EditorStep[],
  position: number,
): {
  previousStep: EditorStep | undefined
  nextStep: EditorStep | undefined
} => ({
  previousStep: steps.find((s) => s.position === position - 1),
  nextStep: steps.find((s) => s.position === position + 1),
})

/**
 * NOTE: this function checks if we should create an empty step.
 * The conditions are:
 * 1. The previous step is an if-then step and the next step is also an if-then step,
 *    which means that the step being deleted is the 'last' step in the if-then group
 * 2. The previous step is an if-then step and there is no next step,
 *    which means that the step being deleted is the 'last' step in the group
 *
 * An explicit if-then V2 block is an exception: the backend repairs its
 * `endStepId` marker when a member is deleted, so this skips placeholder
 * injection for it. The check uses `!= null`, not `Object.hasOwn`, because a
 * marker-less if-then arrives over GraphQL with `endStepId: null` rather than
 * the key being absent.
 */
const shouldCreateEmptyStep = (
  prev?: EditorStep,
  next?: EditorStep,
): boolean => {
  if (!prev || !isIfThenStep(prev)) {
    return false
  }

  if (prev.config?.endStepId != null) {
    return false
  }

  return !next || isIfThenStep(next)
}

export { findAdjacentSteps, shouldCreateEmptyStep }
