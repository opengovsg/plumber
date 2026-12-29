// Avoid cyclic imports when importing the toolbox actions
import '@/apps'
import type { IGlobalVariable, IJSONObject } from '@plumber/types'
import type { QueryResultRow } from 'pg'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import StepError from '@/errors/step'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

import onlyContinueIfAction from '../../actions/only-continue-if'

const mocks = vi.hoisted(() => ({
  setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
}))

// Wraps a single condition row into the v2 grouped shape (one OR-group).
const singleGroup = (row: IJSONObject) => ({ conditions: [{ rows: [row] }] })

const MOCK_FLOW = [
  {
    id: 'trigger',
    appKey: 'formsg',
    key: 'newSubmission',
    position: 1,
  },
  // only continue if before branches
  {
    id: 'test-step',
    appKey: 'toolbox',
    key: onlyContinueIfAction.key,
    position: 2,
  },
  // Branch 1
  {
    id: 'branch-1',
    appKey: 'toolbox',
    key: 'ifThen',
    position: 3,
    parameters: {
      depth: 0,
    },
  },
  // only continue if in branch 1
  {
    id: 'branch-1-only-continue-if',
    appKey: 'toolbox',
    key: onlyContinueIfAction.key,
    position: 4,
  },
  {
    id: 'branch-1-action-2',
    appKey: 'delay',
    key: 'delayFor',
    position: 5,
  },
  {
    id: 'branch-2',
    appKey: 'toolbox',
    key: 'ifThen',
    position: 6,
    parameters: {
      depth: 0,
    },
  },
  // only continue if in branch 2
  {
    id: 'branch-2-only-continue-if',
    appKey: 'toolbox',
    key: onlyContinueIfAction.key,
    position: 7,
  },
  {
    id: 'branch-2-action-1',
    appKey: 'delay',
    key: 'delayUntil',
    position: 8,
  },
]

describe('Only continue if', () => {
  let $: IGlobalVariable
  // The pipe's steps. Left unset, any steps query fails the test.
  let flowSteps: QueryResultRow[] | undefined
  let stepQueries: QueryRecording

  beforeEach(() => {
    flowSteps = undefined
    stepQueries = recordModelQueries(({ statement, bindings }) =>
      flowSteps &&
      statement.startsWith('select steps.* from steps') &&
      bindings.includes('fake-pipe')
        ? { rows: flowSteps }
        : undefined,
    )

    $ = {
      flow: {
        id: 'fake-pipe',
      },
      step: {
        id: 'test-step',
        appKey: 'toolbox',
        key: onlyContinueIfAction.key,
        position: 2,
        parameters: {},
      },
      app: {
        name: 'Toolbox',
      },
      setActionItem: mocks.setActionItem,
    } as unknown as IGlobalVariable
  })

  afterEach(() => {
    stepQueries.restore()
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  it('returns void if condition passes', async () => {
    $.step.parameters = singleGroup({
      field: 1,
      is: 'is',
      condition: 'equals',
      text: 1,
    })

    const result = await onlyContinueIfAction.run!($)
    expect(result).toBeFalsy()
    expect(mocks.setActionItem).toHaveBeenCalledWith({
      raw: { result: true },
    })
  })

  it('passes when any OR-group passes (first group fails, second passes)', async () => {
    $.step.parameters = {
      conditions: [
        { rows: [{ field: 1, is: 'is', condition: 'equals', text: 2 }] },
        { rows: [{ field: 1, is: 'is', condition: 'equals', text: 1 }] },
      ],
    }

    const result = await onlyContinueIfAction.run!($)
    expect(result).toBeFalsy()
    expect(mocks.setActionItem).toHaveBeenCalledWith({
      raw: { result: true },
    })
  })

  it('AND-s rows within a group (all rows must pass)', async () => {
    $.step.parameters = {
      conditions: [
        {
          rows: [
            { field: 1, is: 'is', condition: 'equals', text: 1 },
            { field: 'a', is: 'is', condition: 'equals', text: 'b' },
          ],
        },
      ],
    }

    flowSteps = MOCK_FLOW

    const result = await onlyContinueIfAction.run!($)
    expect(result).toStrictEqual({
      nextStep: { command: 'stop-execution' },
    })
    expect(mocks.setActionItem).toHaveBeenCalledWith({
      raw: { result: false },
    })
  })

  it('stops execution if condition fails before branches', async () => {
    $.step.parameters = singleGroup({
      field: 1,
      is: 'is',
      condition: 'contains',
      text: 0,
    })

    flowSteps = MOCK_FLOW

    const result = await onlyContinueIfAction.run!($)
    expect(result).toStrictEqual({
      nextStep: { command: 'stop-execution' },
    })
    expect(mocks.setActionItem).toHaveBeenCalledWith({
      raw: { result: false },
    })
  })

  it('only continue if in branch 1 jumps to branch 2 if condition fails', async () => {
    // update only continue if to step 4
    $.step = {
      ...MOCK_FLOW[3],
      parameters: singleGroup({
        field: 1,
        is: 'not',
        condition: 'equals',
        text: 1,
      }),
      version: 2,
    }

    // getStepIdToSkipTo queries to find the governing (legacy) if-then, then
    // the legacy engine queries again — so both reads need the same flow.
    flowSteps = MOCK_FLOW

    const result = await onlyContinueIfAction.run!($)
    expect(result).toStrictEqual({
      nextStep: { command: 'jump-to-step', stepId: 'branch-2' },
    })
    expect(mocks.setActionItem).toHaveBeenCalledWith({
      raw: { result: false },
    })
  })

  it('execution ends when only continue if in last branch fails', async () => {
    // update only continue if to step 7
    $.step = {
      ...MOCK_FLOW[6],
      parameters: singleGroup({
        field: 1,
        is: 'not',
        condition: 'equals',
        text: 1,
      }),
      version: 2,
    }

    // getStepIdToSkipTo queries to find the governing (legacy) if-then, then
    // the legacy engine queries again — so both reads need the same flow.
    flowSteps = MOCK_FLOW

    const result = await onlyContinueIfAction.run!($)
    expect(result).toStrictEqual({
      nextStep: { command: 'stop-execution' },
    })
    expect(mocks.setActionItem).toHaveBeenCalledWith({
      raw: { result: false },
    })
  })

  it('should throw step error if invalid condition is configured', async () => {
    const invalidCondition = '==='
    $.step.parameters = singleGroup({
      field: 1,
      is: 'is',
      condition: invalidCondition,
      text: 0,
    })

    // throw partial step error message
    await expect(onlyContinueIfAction.run!($)).rejects.toThrow(
      `Conditional logic block contains an unknown operator: ${invalidCondition}`,
    )
    await expect(onlyContinueIfAction.run!($)).rejects.toMatchObject({
      kind: 'internal',
    })
  })

  it('marks an invalid date in the field as a config error', async () => {
    $.step.parameters = singleGroup({
      field: 'not a date',
      is: 'is',
      condition: 'after',
      text: '04 Nov 2024',
    })

    await expect(onlyContinueIfAction.run!($)).rejects.toMatchObject({
      kind: 'config',
      message: expect.stringContaining(
        'Error in condition group 1: Invalid date used in field for comparison',
      ),
    })
  })

  it('returns void if field is empty', async () => {
    $.step.parameters = singleGroup({
      field: '',
      is: 'is',
      condition: 'empty',
    })

    const result = await onlyContinueIfAction.run!($)
    expect(result).toBeFalsy()
    expect(mocks.setActionItem).toHaveBeenCalledWith({
      raw: { result: true },
    })
  })

  it.each([
    { field: 123, is: 'is', condition: 'gte', text: 123 },
    { field: 123, is: 'is', condition: 'gt', text: 122 },
    { field: 123, is: 'is', condition: 'lte', text: 123 },
    { field: 123, is: 'is', condition: 'lt', text: 124 },
    { field: 123, is: 'not', condition: 'lt', text: 123 },
  ])(
    'returns void if numbers are used for operator comparison',
    async ({ field, is, condition, text }) => {
      $.step.parameters = singleGroup({
        field,
        is,
        condition,
        text,
      })

      const result = await onlyContinueIfAction.run!($)
      expect(result).toBeFalsy()
      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: { result: true },
      })
    },
  )

  it('should throw step error if a non-number is used for operator comparison', async () => {
    $.step.parameters = singleGroup({
      field: 123,
      is: 'is',
      condition: 'gte',
      text: '19 Nov 2021',
    })

    await expect(onlyContinueIfAction.run!($)).rejects.toThrow(StepError)
    await expect(onlyContinueIfAction.run!($)).rejects.toMatchObject({
      kind: 'config',
    })
  })
})
