import type { VariableInfoMap } from '@/components/RichTextEditor/utils'

const VARIABLE_PLACEHOLDER = /{{[^{}]+}}/g
const HAS_PLACEHOLDER = /{{[^{}]+}}/

export const resolveTestValue = (
  value: string,
  varInfoMap: VariableInfoMap,
): string => {
  return value.replace(
    VARIABLE_PLACEHOLDER,
    (placeholder) => varInfoMap.get(placeholder)?.testRunValue ?? placeholder,
  )
}

/** True when a variable has no test run value, so the real value is unknown. */
export const hasUnresolvedVariable = (value: string): boolean => {
  return HAS_PLACEHOLDER.test(value)
}
