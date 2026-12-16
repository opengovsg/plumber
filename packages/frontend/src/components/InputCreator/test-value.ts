import type { VariableInfoMap } from '@/components/RichTextEditor/utils'

const VARIABLE_PLACEHOLDER = /{{[^{}]+}}/g
const HAS_PLACEHOLDER = /{{[^{}]+}}/

/** Swaps each variable placeholder for its test run value. */
export function resolveTestValue(
  value: string,
  varInfoMap: VariableInfoMap,
): string {
  return value.replace(
    VARIABLE_PLACEHOLDER,
    (placeholder) => varInfoMap.get(placeholder)?.testRunValue ?? placeholder,
  )
}

/** True when a variable has no test run value, so the real value is unknown. */
export function hasUnresolvedVariable(value: string): boolean {
  return HAS_PLACEHOLDER.test(value)
}
