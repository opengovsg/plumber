import { describe, expect, it } from 'vitest'

import { getWorkflowKey, mergeWorkflows } from '../workflows'

const proposal = (name: string) => ({ name, trigger: {}, actions: [] })
const pipe = (pipeId: string, name: string) => ({ pipeId, name, steps: [] })

describe('mergeWorkflows', () => {
  it('keeps both proposals from one turn in order', () => {
    const merged = mergeWorkflows(undefined, [proposal('A'), proposal('B')])
    expect(merged.map((w) => w.name)).toEqual(['A', 'B'])
  })

  it('replaces the proposal with the pipe of the same name', () => {
    const merged = mergeWorkflows(
      [proposal('A'), proposal('B')],
      [pipe('p1', 'A')],
    )
    expect(merged.map(getWorkflowKey)).toEqual(['p1', 'proposal:B'])
  })

  it('replaces unbuilt proposals when new proposals arrive', () => {
    const merged = mergeWorkflows(
      [proposal('A'), proposal('B')],
      [proposal('A2'), proposal('B2')],
    )
    expect(merged.map((w) => w.name)).toEqual(['A2', 'B2'])
  })

  it('updates a known pipe in place', () => {
    const merged = mergeWorkflows(
      [pipe('p1', 'A'), pipe('p2', 'B')],
      [pipe('p1', 'A renamed')],
    )
    expect(merged.map((w) => w.name)).toEqual(['A renamed', 'B'])
  })

  it('never keeps more than five workflows', () => {
    const merged = mergeWorkflows(
      ['A', 'B', 'C', 'D', 'E'].map((name) => pipe(`p-${name}`, name)),
      [pipe('p-F', 'F')],
    )
    expect(merged).toHaveLength(5)
  })
})
