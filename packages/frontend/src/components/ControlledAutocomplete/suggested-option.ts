import type { IFieldDropdownOption } from '@plumber/types'

export const SUGGESTED_BADGE_TEXT = 'Suggested'

export const putSuggestedFirst = (
  options: readonly IFieldDropdownOption[],
  suggestedValue: IFieldDropdownOption['value'] | undefined,
): readonly IFieldDropdownOption[] => {
  const suggested = options.find((option) => option.value === suggestedValue)

  if (suggestedValue === undefined || suggested === undefined) {
    return options
  }

  return [suggested, ...options.filter((option) => option !== suggested)]
}
