import { describe, expect, it } from 'vitest'

import { defaultFilter } from '../defaultFilter'

describe('defaultFilter', () => {
  const items = [
    { value: 'formsgDateField', label: 'DD MMM YYYY', badgeText: 'FormSG' },
    { value: 'dd/LL/yyyy', label: 'DD/MM/YYYY', description: '25/03/2024' },
  ]

  it('finds an item by its badge text', () => {
    expect(defaultFilter(items, 'FormSG')).toEqual([items[0]])
  })

  it('still finds an item by its label', () => {
    expect(defaultFilter(items, 'DD/MM')).toContain(items[1])
  })
})
