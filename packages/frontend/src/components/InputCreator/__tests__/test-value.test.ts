import { describe, expect, it } from 'vitest'

import type { VariableInfoMap } from '@/components/RichTextEditor/utils'

import { hasUnresolvedVariable, resolveTestValue } from '../test-value'

describe('resolveTestValue', () => {
  const varInfoMap: VariableInfoMap = new Map([
    ['{{step.a.date}}', { label: 'Date', testRunValue: '25 Mar 2024' }],
  ])

  it('swaps a known placeholder for its test value', () => {
    expect(resolveTestValue('{{step.a.date}}', varInfoMap)).toBe('25 Mar 2024')
  })

  it('keeps an unknown placeholder', () => {
    expect(resolveTestValue('{{step.b.x}}', varInfoMap)).toBe('{{step.b.x}}')
  })
})

describe('hasUnresolvedVariable', () => {
  it('flags a placeholder left after resolving', () => {
    expect(hasUnresolvedVariable('{{step.b.x}}')).toBe(true)
    expect(hasUnresolvedVariable('25 Mar 2024')).toBe(false)
  })
})
