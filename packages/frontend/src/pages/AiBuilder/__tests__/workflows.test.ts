import { describe, expect, it } from 'vitest'

import {
  buildStepIdMapping,
  describeViewedWorkflow,
  getWorkflowKey,
  mergeWorkflows,
  toProposals,
  withWorkflowPipeNames,
} from '../workflows'

const proposal = (name: string) => ({ name, trigger: {}, actions: [] })
const pipe = (pipeId: string, name: string) => ({ pipeId, name, steps: [] })

describe('mergeWorkflows', () => {
  it('keeps both proposals from one turn in order', () => {
    const merged = mergeWorkflows(undefined, [proposal('A'), proposal('B')])
    expect(merged.map((w) => w.name)).toStrictEqual(['A', 'B'])
  })

  it('replaces the proposal with the pipe of the same name', () => {
    const merged = mergeWorkflows(
      [proposal('A'), proposal('B')],
      [pipe('p1', 'A')],
    )

    expect(merged.map(getWorkflowKey)).toStrictEqual(['p1', 'proposal:B'])
  })

  it('replaces unbuilt proposals when new proposals arrive', () => {
    const merged = mergeWorkflows(
      [proposal('A'), proposal('B')],
      [proposal('A2'), proposal('B2')],
    )

    expect(merged.map((w) => w.name)).toStrictEqual(['A2', 'B2'])
  })

  it('updates a known pipe in place', () => {
    const merged = mergeWorkflows(
      [pipe('p1', 'A'), pipe('p2', 'B')],
      [pipe('p1', 'A renamed')],
    )

    expect(merged.map((w) => w.name)).toStrictEqual(['A renamed', 'B'])
  })

  it('never keeps more than five workflows', () => {
    const merged = mergeWorkflows(
      ['A', 'B', 'C', 'D', 'E'].map((name) => pipe(`p-${name}`, name)),
      [pipe('p-F', 'F')],
    )

    expect(merged).toHaveLength(5)
  })

  it('keeps the newest pipe and drops the oldest when the list is full', () => {
    const merged = mergeWorkflows(
      ['A', 'B', 'C', 'D', 'E'].map((name) => pipe(`p-${name}`, name)),
      [pipe('p-F', 'F')],
    )

    expect(merged.map((w) => w.pipeId)).toStrictEqual([
      'p-B',
      'p-C',
      'p-D',
      'p-E',
      'p-F',
    ])
  })
})

const step = (id: string, status = 'completed') => ({
  id,
  appKey: 'formsg',
  key: 'newSubmission',
  type: 'trigger',
  status,
})

describe('buildStepIdMapping', () => {
  it('returns null when no pipe has configured steps', () => {
    expect(buildStepIdMapping(proposal('A'), [proposal('A')])).toBeNull()
  })

  it('lists one pipe without a pipe header', () => {
    const viewed = { pipeId: 'p-1', name: 'A', steps: [step('s-1')] }
    expect(buildStepIdMapping(viewed, [viewed])).toBe(
      '1. formsg/newSubmission (trigger) — id: s-1',
    )
  })

  it('groups steps by pipe when there are several', () => {
    const a = { pipeId: 'p-1', name: 'A', steps: [step('s-1')] }
    const b = { pipeId: 'p-2', name: 'B', steps: [step('s-2')] }
    expect(buildStepIdMapping(b, [a, b])).toBe(
      'Pipe p-1:\n1. formsg/newSubmission (trigger) — id: s-1\n\n' +
        'Pipe p-2:\n1. formsg/newSubmission (trigger) — id: s-2',
    )
  })
})

describe('describeViewedWorkflow', () => {
  it('reports the viewed position and the unfinished workflows', () => {
    const a = { pipeId: 'p-1', name: 'A', steps: [step('s-1', 'incomplete')] }
    const b = { pipeId: 'p-2', name: 'B', steps: [step('s-2')] }
    expect(describeViewedWorkflow(b, [a, b])).toStrictEqual({
      position: 2,
      total: 2,
      pipeId: 'p-2',
      unfinishedPositions: [1],
    })
  })
})

describe('toProposals', () => {
  it('gives proposals with the same name different keys', () => {
    const [first, second] = toProposals(
      [proposal('Same'), proposal('Same')],
      'msg-1',
    )

    expect(getWorkflowKey(first)).not.toBe(getWorkflowKey(second))
  })
})

describe(withWorkflowPipeNames, () => {
  it('adds built pipe names over the selected names', () => {
    expect(
      withWorkflowPipeNames({ aaa: 'Old name', bbb: 'Selected' }, [
        { pipeId: 'AAA', name: 'Renamed pipe' },
        { name: 'Proposal only' },
      ]),
    ).toStrictEqual({ aaa: 'Renamed pipe', bbb: 'Selected' })
  })
})
