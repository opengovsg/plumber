import type { IJSONObject } from '@plumber/types'

export const VARIABLE_REGEX =
  /(\{\{step\.[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}(?:\.[\da-zA-Z\-_ ]+)+\}\})/u

const GLOBAL_VARIABLE_REGEX = new RegExp(VARIABLE_REGEX, 'gu')

/**
 * NOTE: this function is used to check if a step references another step.
 * @param stepParams parameters of a step
 * @param stepIdSet set of step id(s) that are being deleted
 * @returns this returns whether parameters are referencing a step that is being deleted
 */
export const hasStepReference = (
  stepParams: IJSONObject,
  stepIdSet: Set<string>,
) => {
  const missing = new Set()

  const traverse = (obj: unknown) => {
    if (!obj) {
      return
    }

    if (typeof obj === 'string') {
      const regex = new RegExp(GLOBAL_VARIABLE_REGEX, 'gu')
      let match

      while ((match = regex.exec(obj)) !== null) {
        try {
          const stepId = match[1].split('.')[1]

          if (stepIdSet.has(stepId)) {
            missing.add(stepId)
          }
        } catch {
          continue
        }
      }
    } else if (Array.isArray(obj)) {
      obj.forEach(traverse)
    } else if (obj && typeof obj === 'object') {
      Object.values(obj).forEach(traverse)
    }
  }

  traverse(stepParams)

  return missing.size > 0
}
