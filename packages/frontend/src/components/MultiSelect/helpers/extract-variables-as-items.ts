import type { ComboboxItem } from '@opengovsg/design-system-react'
import type {
  IApp,
  IExecutionStep,
  TDataOutMetadatumType,
} from '@plumber/types'

import { extractVariables } from '@/helpers/variables'

/**
 * @deprecated this function is unused, current resides in MultiSelect component
 */
const extractVariablesAsItems = (
  executionSteps: IExecutionStep[],
  allowedTypes: TDataOutMetadatumType[] | null,
  allApps: IApp[],
): ComboboxItem[] => {
  const stepsWithVariables = extractVariables(
    executionSteps,
    undefined,
    allApps,
  )

  const result: ComboboxItem[] = []

  for (const step of stepsWithVariables) {
    for (const variable of step.output) {
      // Remove variables with types we don't want; untyped variables are
      // considered text.
      //
      // V8 should hoist this out of the loop automatically, so leaving check
      // inside the loop for more concise code.
      if (allowedTypes && !allowedTypes.includes(variable.type ?? 'text')) {
        continue
      }

      result.push({
        label: `[${step.name}] ${variable.label ?? variable.name}`,
        description: variable.displayedValue ?? String(variable.value),
        value: `{{${variable.name}}}`,
      })
    }
  }

  return result
}

export default extractVariablesAsItems
