import { describe, expect, it } from 'vitest'

import { putSuggestedFirst } from '../suggested-option'

describe(putSuggestedFirst, () => {
  const options = [
    { label: 'DD/MM/YYYY', value: 'dd/LL/yyyy' },
    { label: 'YYYY-MM-DD', value: 'yyyy-LL-dd' },
    { label: 'HH:mm', value: 'HH:mm' },
  ]

  it('moves the suggested option to the top and keeps the rest in order', () => {
    expect(
      putSuggestedFirst(options, 'HH:mm').map((option) => option.value),
    ).toStrictEqual(['HH:mm', 'dd/LL/yyyy', 'yyyy-LL-dd'])
  })

  it('keeps the list as it is without a suggestion', () => {
    expect(putSuggestedFirst(options, undefined)).toBe(options)
  })

  it('keeps the list as it is when the suggestion is not an option', () => {
    expect(putSuggestedFirst(options, 'formsgDateField')).toBe(options)
  })
})
