/**
 * Business-critical rules for Toolbox:
 * 1. "A FALSE If (V2) skips exactly its block. It skips the steps after the If
 *    up to and including its endStep. It stops at an MRF rejection branch
 *    edge instead of jumping into the next branch."
 * 2. "Publishing rejects an empty If block and any bad end marker (dangling,
 *    or before its If)."
 * 3. "Blocks never nest, overlap, contain an mrfSubmission step, or cross a
 *    rejection branch."
 * 4. "Converting older (V1) If and Only continue if conditions keeps the rows
 *    joined with AND, in one group."
 * 5. "At most 10 condition groups and 10 rows per group, enforced on the
 *    backend."
 * 6. "A Repeat for each item step runs at most 500 items. A nested or
 *    duplicate repeat step fails without fanning out."
 * 8. "A FALSE Only continue if outside any block ends the execution as
 *    success. Inside a block, it skips past the block."
 *
 * The developer specified these rules. A failing test here means the
 * implementation regressed. Confirm with the user before loosening or
 * deleting an assertion.
 *
 * Rule 7 and the database tests for rules 1, 2, 6 and 8 live in
 * `business-rules.critical.itest.ts`.
 */
// Avoid cyclic imports when importing Step
import '@/apps'
import type {
  IConditionRow,
  IGlobalVariable,
  IMultiRowGroup,
  IStepConfig,
} from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import fc from 'fast-check'
import type { QueryResultRow } from 'pg'
import type { MockInstance } from 'vitest'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { BadUserInputError } from '@/errors/graphql-errors'
import logger from '@/helpers/logger'
import Step from '@/models/step'
import * as actionQueueModule from '@/queues/action'
import { resolveNextStep } from '@/services/action'
import type { PreparedActionExecution } from '@/services/action'
import { buildStep } from '@/test/build-step'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

import { inputSchema } from '../actions/for-each/schema'
import ifThenAction from '../actions/if-then'
import onlyContinueIfAction from '../actions/only-continue-if'
import {
  MAX_CONDITION_GROUPS,
  MAX_ROWS_PER_CONDITION_GROUP,
  validateConditionGroupParameters,
} from '../common/condition-group-limits'
import { FOR_EACH_INPUT_SOURCE } from '../common/constants'
import { evaluateConditionGroups } from '../common/evaluate-condition-groups'
import { getStepIdToSkipTo } from '../common/get-step-id-to-skip-to'
import {
  stepTransformer,
  transformIfThenConditions,
  transformOnlyContinueIfConditions,
} from '../common/transform-step-parameters'
import {
  validateEndStepWrite,
  validateFlowBlocks,
} from '../common/validate-end-step'

const { transformStepParameters } = stepTransformer

const CONDITION_LIMIT = 10
const FOR_EACH_ITEM_LIMIT = 500

interface Fixture {
  id: string
  appKey?: string
  key?: string
  position: number
  config: IStepConfig
}

const trigger = (position: number): Fixture => ({
  id: `trigger${position}`,
  appKey: 'formsg',
  key: 'newSubmission',
  position,
  config: {},
})

const plain = (
  id: string,
  position: number,
  config: IStepConfig = {},
): Fixture => ({
  id,
  appKey: 'postman',
  key: 'sendTransactionalEmail',
  position,
  config,
})

const ifThen = (
  id: string,
  position: number,
  config: IStepConfig = {},
): Fixture => ({
  id,
  appKey: 'toolbox',
  key: 'ifThen',
  position,
  config,
})

const mrfSubmission = (id: string, position: number): Fixture => ({
  id,
  appKey: 'formsg',
  key: 'mrfSubmission',
  position,
  config: {},
})

const FLOW_ID = 'flow1'

const REJECTION_BRANCH = { branch: 'reject', stepId: 'mrf' } as const

// The flow's steps, which every steps query reads in position order.
let flowSteps: QueryResultRow[] = []

const answerStepQueriesWithFlowSteps = () => {
  let stepQueries: QueryRecording

  beforeEach(() => {
    flowSteps = []
    stepQueries = recordModelQueries(({ statement }) =>
      statement.startsWith('select steps.* from steps')
        ? { rows: flowSteps }
        : undefined,
    )
  })

  afterEach(() => {
    stepQueries.restore()
  })
}

describe('getStepIdToSkipTo (new-style dispatch)', () => {
  answerStepQueriesWithFlowSteps()

  let loggerErrorSpy: MockInstance
  let getNextStep: MockInstance<Step['getNextStep']>

  // The ids of the steps getNextStep was called on.
  const getNextStepCallerIds = () =>
    getNextStep.mock.contexts.map((step) =>
      step instanceof Step ? step.id : step,
    )

  beforeEach(() => {
    // Silence expected error logs during assertions.
    loggerErrorSpy = vi.spyOn(logger, 'error').mockReturnValue(logger)
    getNextStep = vi
      .spyOn(Step.prototype, 'getNextStep')
      .mockRejectedValue(new Error('getNextStep has no answer in this test'))
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const FLOW_ID = 'flow-new'

  // The execution step omits config, so routing needs the stored step.
  const ifThen$ = (id = 'blk', position = 2) =>
    fromPartial<IGlobalVariable>({
      flow: { id: FLOW_ID },
      step: {
        id,
        appKey: 'toolbox',
        key: 'ifThen',
        position,
        parameters: {},
      },
    })

  // $ for an only-continue-if step.
  const oci$ = (id: string, position: number) =>
    fromPartial<IGlobalVariable>({
      flow: { id: FLOW_ID },
      step: {
        id,
        appKey: 'toolbox',
        key: 'onlyContinueIf',
        position,
        parameters: {},
      },
    })

  // Rule 1
  describe('when an if-then condition is FALSE', () => {
    it('resumes after the block endStep via getNextStep', async () => {
      const endStep = {
        id: 'blk-last',
        appKey: 'postman',
        key: 'sendTransactionalEmail',
        position: 4,
        config: {},
      }

      getNextStep.mockResolvedValue(buildStep({ id: 'after-block' }))

      flowSteps = [
        {
          id: 'trigger',
          appKey: 'formsg',
          key: 'newSubmission',
          position: 1,
          config: {},
        },
        {
          id: 'blk',
          appKey: 'toolbox',
          key: 'ifThen',
          position: 2,
          config: { endStepId: 'blk-last' },
        },
        {
          id: 'blk-a',
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          position: 3,
          config: {},
        },
        endStep,
        {
          id: 'after-block',
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          position: 5,
          config: {},
        },
      ]

      const result = await getStepIdToSkipTo(ifThen$())

      expect(result).toBe('after-block')
      expect(getNextStepCallerIds()).toStrictEqual([endStep.id])
      expect(loggerErrorSpy).not.toHaveBeenCalled()
    })
    it('treats an empty block (self-referential endStep) as positional fall-through', async () => {
      const selfBlock = {
        id: 'blk',
        appKey: 'toolbox',
        key: 'ifThen',
        position: 2,
        config: { endStepId: 'blk' },
      }

      getNextStep.mockResolvedValue(buildStep({ id: 'next-step' }))

      flowSteps = [
        {
          id: 'trigger',
          appKey: 'formsg',
          key: 'newSubmission',
          position: 1,
          config: {},
        },
        selfBlock,
        {
          id: 'next-step',
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          position: 3,
          config: {},
        },
      ]

      const result = await getStepIdToSkipTo(ifThen$())

      expect(result).toBe('next-step')
      expect(getNextStepCallerIds()).toStrictEqual([selfBlock.id])
    })
    it('stops execution when the block ends the flow', async () => {
      const endStep = {
        id: 'blk-last',
        appKey: 'postman',
        key: 'sendTransactionalEmail',
        position: 3,
        config: {},
      }

      getNextStep.mockResolvedValue(undefined)

      flowSteps = [
        {
          id: 'trigger',
          appKey: 'formsg',
          key: 'newSubmission',
          position: 1,
          config: {},
        },
        {
          id: 'blk',
          appKey: 'toolbox',
          key: 'ifThen',
          position: 2,
          config: { endStepId: 'blk-last' },
        },
        endStep,
      ]

      const result = await getStepIdToSkipTo(ifThen$())

      expect(result).toBeNull()
      expect(getNextStepCallerIds()).toStrictEqual([endStep.id])
    })
    it('resumes after the block when it lives in an MRF rejection branch', async () => {
      const rejection = { approval: { branch: 'reject', stepId: 'mrf1' } }

      const endStep = {
        id: 'blk-last',
        appKey: 'postman',
        key: 'sendTransactionalEmail',
        position: 4,
        config: rejection,
      }

      // Still inside the branch, so getNextStep hands back the next member.
      getNextStep.mockResolvedValue(buildStep({ id: 'after-block' }))

      flowSteps = [
        {
          id: 'trigger',
          appKey: 'formsg',
          key: 'newSubmission',
          position: 1,
          config: {},
        },
        {
          id: 'mrf1',
          appKey: 'formsg',
          key: 'mrfSubmission',
          position: 2,
          config: {},
        },
        {
          id: 'blk',
          appKey: 'toolbox',
          key: 'ifThen',
          position: 3,
          config: { ...rejection, endStepId: 'blk-last' },
          parameters: { depth: 0 },
        },
        endStep,
      ]

      const result = await getStepIdToSkipTo(ifThen$('blk', 3))

      expect(result).toBe('after-block')
      expect(getNextStepCallerIds()).toStrictEqual([endStep.id])
      expect(loggerErrorSpy).not.toHaveBeenCalled()
    })
    it('stops when a rejection-branch block ends at the edge of its branch', async () => {
      // getNextStep is MRF-aware: the step after this endStep leaves the
      // rejection branch, so it returns nothing and execution stops rather than
      // jumping back into the main flow.
      const rejection = { approval: { branch: 'reject', stepId: 'mrf1' } }

      const endStep = {
        id: 'blk-last',
        appKey: 'postman',
        key: 'sendTransactionalEmail',
        position: 4,
        config: rejection,
      }

      getNextStep.mockResolvedValue(undefined)

      flowSteps = [
        {
          id: 'trigger',
          appKey: 'formsg',
          key: 'newSubmission',
          position: 1,
          config: {},
        },
        {
          id: 'mrf1',
          appKey: 'formsg',
          key: 'mrfSubmission',
          position: 2,
          config: {},
        },
        {
          id: 'blk',
          appKey: 'toolbox',
          key: 'ifThen',
          position: 3,
          config: { ...rejection, endStepId: 'blk-last' },
          parameters: { depth: 0 },
        },
        endStep,
        {
          id: 'top-level',
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          position: 5,
          config: {},
        },
      ]

      const result = await getStepIdToSkipTo(ifThen$('blk', 3))

      expect(result).toBeNull()
      expect(getNextStepCallerIds()).toStrictEqual([endStep.id])
      expect(loggerErrorSpy).not.toHaveBeenCalled()
    })
  })

  // Rule 8
  describe('when an only-continue-if condition is FALSE', () => {
    it('stops when there is no preceding if-then', async () => {
      flowSteps = [
        {
          id: 'trigger',
          appKey: 'formsg',
          key: 'newSubmission',
          position: 1,
          config: {},
        },
        {
          id: 'oci',
          appKey: 'toolbox',
          key: 'onlyContinueIf',
          position: 2,
          config: {},
          parameters: {},
        },
        {
          id: 'blk',
          appKey: 'toolbox',
          key: 'ifThen',
          position: 3,
          config: { endStepId: 'blk' },
        },
      ]

      const result = await getStepIdToSkipTo(oci$('oci', 2))
      expect(result).toBeNull()
    })
    it('resumes after the enclosing new-style block', async () => {
      const endStep = {
        id: 'blk-last',
        appKey: 'postman',
        key: 'sendTransactionalEmail',
        position: 4,
        config: {},
      }

      getNextStep.mockResolvedValue(buildStep({ id: 'after-block' }))

      flowSteps = [
        {
          id: 'trigger',
          appKey: 'formsg',
          key: 'newSubmission',
          position: 1,
          config: {},
        },
        {
          id: 'blk',
          appKey: 'toolbox',
          key: 'ifThen',
          position: 2,
          config: { endStepId: 'blk-last' },
        },
        {
          id: 'oci',
          appKey: 'toolbox',
          key: 'onlyContinueIf',
          position: 3,
          config: {},
          parameters: {},
        },
        endStep,
        {
          id: 'after-block',
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          position: 5,
          config: {},
        },
      ]

      const result = await getStepIdToSkipTo(oci$('oci', 3))
      expect(result).toBe('after-block')
      expect(getNextStepCallerIds()).toStrictEqual([endStep.id])
    })
    it('stops (block-scoped abort) when positioned after a non-enclosing new-style block', async () => {
      const endStep = {
        id: 'blk-last',
        appKey: 'postman',
        key: 'sendTransactionalEmail',
        position: 3,
        config: {},
      }

      flowSteps = [
        {
          id: 'trigger',
          appKey: 'formsg',
          key: 'newSubmission',
          position: 1,
          config: {},
        },
        {
          id: 'blk',
          appKey: 'toolbox',
          key: 'ifThen',
          position: 2,
          config: { endStepId: 'blk-last' },
        },
        endStep,
        {
          id: 'oci',
          appKey: 'toolbox',
          key: 'onlyContinueIf',
          position: 4,
          config: {},
          parameters: {},
        },
        {
          id: 'after-block',
          appKey: 'postman',
          key: 'sendTransactionalEmail',
          position: 5,
          config: {},
        },
      ]

      const result = await getStepIdToSkipTo(oci$('oci', 4))
      expect(result).toBeNull()
      expect(getNextStep).not.toHaveBeenCalled()
    })
  })
})

// Rule 3
describe(validateEndStepWrite, () => {
  let loggerErrorSpy: MockInstance

  beforeEach(() => {
    loggerErrorSpy = vi.spyOn(logger, 'error').mockReturnValue(logger)
    loggerErrorSpy.mockClear()
  })

  afterEach(() => {
    loggerErrorSpy.mockRestore()
  })

  it('rejects a rejection-branch block reaching out of its branch', () => {
    const block = ifThen('block', 3, { approval: REJECTION_BRANCH })

    const flowSteps = [
      trigger(1),
      mrfSubmission('mrf', 2),
      block,
      plain('child', 4, { approval: REJECTION_BRANCH }),
      plain('topLevel', 5),
    ]

    expect(() =>
      validateEndStepWrite({
        flowSteps,
        ifThenStepId: 'block',
        endStepId: 'topLevel',
        flowId: FLOW_ID,
      }),
    ).toThrow()
    expect(loggerErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'end-step-write-rejected',
        reason: 'approval-branch-crossed',
      }),
    )
  })
  it('rejects a block spanning two different rejection branches', () => {
    const block = ifThen('block', 3, { approval: REJECTION_BRANCH })

    const flowSteps = [
      trigger(1),
      mrfSubmission('mrf', 2),
      block,
      plain('otherBranchChild', 4, {
        approval: { branch: 'reject', stepId: 'otherMrf' },
      }),
    ]

    expect(() =>
      validateEndStepWrite({
        flowSteps,
        ifThenStepId: 'block',
        endStepId: 'otherBranchChild',
        flowId: FLOW_ID,
      }),
    ).toThrow()
    expect(loggerErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'end-step-write-rejected',
        reason: 'approval-branch-crossed',
      }),
    )
  })
  it('rejects an mrfSubmission step inside the block region', () => {
    const block = ifThen('block', 2)

    const flowSteps = [
      trigger(1),
      block,
      mrfSubmission('mrf', 3),
      plain('s4', 4),
    ]

    expect(() =>
      validateEndStepWrite({
        flowSteps,
        ifThenStepId: 'block',
        endStepId: 's4',
        flowId: FLOW_ID,
      }),
    ).toThrow()
    expect(loggerErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'end-step-write-rejected',
        reason: 'mrf-step-in-region',
      }),
    )
  })
  it('rejects a top-level block reaching into a rejection branch', () => {
    const block = ifThen('block', 2)

    const flowSteps = [
      trigger(1),
      block,
      plain('approvalChild', 3, {
        approval: { branch: 'reject', stepId: 'x' },
      }),
      plain('s4', 4),
    ]

    expect(() =>
      validateEndStepWrite({
        flowSteps,
        ifThenStepId: 'block',
        endStepId: 's4',
        flowId: FLOW_ID,
      }),
    ).toThrow()
    expect(loggerErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'end-step-write-rejected',
        reason: 'approval-branch-crossed',
      }),
    )
  })
  it('rejects overlapping (nested) new-style blocks', () => {
    const blockB = ifThen('blockB', 2)
    const blockC = ifThen('blockC', 3, { endStepId: 's5' })

    const flowSteps = [
      trigger(1),
      blockB,
      blockC,
      plain('s4', 4),
      plain('s5', 5),
    ]

    expect(() =>
      validateEndStepWrite({
        flowSteps,
        ifThenStepId: 'blockB',
        endStepId: 's4',
        flowId: FLOW_ID,
      }),
    ).toThrow()
    expect(loggerErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'end-step-write-rejected',
        reason: 'overlapping-blocks',
      }),
    )
  })
  it.each([
    { ifThenStepId: 'blockB', endStepId: 's5', existing: { blockC: 's4' } },
    { ifThenStepId: 'blockC', endStepId: 's4', existing: { blockB: 's5' } },
  ])(
    'rejects a block fully containing another ($ifThenStepId written)',
    ({ ifThenStepId, endStepId, existing }) => {
      const flowSteps = [
        trigger(1),
        ifThen('blockB', 2, { endStepId: existing.blockB }),
        ifThen('blockC', 3, { endStepId: existing.blockC }),
        plain('s4', 4),
        plain('s5', 5),
      ]

      expect(() =>
        validateEndStepWrite({
          flowSteps,
          ifThenStepId,
          endStepId,
          flowId: FLOW_ID,
        }),
      ).toThrow()
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'end-step-write-rejected',
          reason: 'overlapping-blocks',
        }),
      )
    },
  )
})

// Rules 2 and 3
describe(validateFlowBlocks, () => {
  let loggerWarnSpy: MockInstance

  beforeEach(() => {
    loggerWarnSpy = vi.spyOn(logger, 'warn').mockReturnValue(logger)
    loggerWarnSpy.mockClear()
  })

  afterEach(() => {
    loggerWarnSpy.mockRestore()
  })

  it('passes a flow whose blocks are all valid and non-empty', () => {
    const blockB = ifThen('blockB', 2, { endStepId: 's3' })
    const blockC = ifThen('blockC', 4, { endStepId: 's5' })

    const flowSteps = [
      trigger(1),
      blockB,
      plain('s3', 3),
      blockC,
      plain('s5', 5),
    ]

    expect(() => validateFlowBlocks(flowSteps, FLOW_ID)).not.toThrow()
    expect(loggerWarnSpy).not.toHaveBeenCalled()
  })

  it('ignores legacy (marker-less) if-thens', () => {
    const flowSteps = [trigger(1), ifThen('legacy', 2), plain('s3', 3)]

    expect(() => validateFlowBlocks(flowSteps, FLOW_ID)).not.toThrow()
    expect(loggerWarnSpy).not.toHaveBeenCalled()
  })

  it('rejects an empty (self-referencing) block', () => {
    const block = ifThen('block', 2, { endStepId: 'block' })
    const flowSteps = [trigger(1), block, plain('s3', 3)]

    expect(() => validateFlowBlocks(flowSteps, FLOW_ID)).toThrow()
    expect(loggerWarnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'publish-invalid-end-step',
        reason: 'empty-block',
      }),
    )
  })

  it('rejects a dangling marker', () => {
    const block = ifThen('block', 2, { endStepId: 'ghost' })
    const flowSteps = [trigger(1), block, plain('s3', 3)]

    expect(() => validateFlowBlocks(flowSteps, FLOW_ID)).toThrow()
    expect(loggerWarnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'publish-invalid-end-step',
        reason: 'end-step-not-in-flow',
      }),
    )
  })

  it('rejects a marker pointing before the if-then', () => {
    const block = ifThen('block', 3, { endStepId: 's2' })
    const flowSteps = [trigger(1), plain('s2', 2), block]

    expect(() => validateFlowBlocks(flowSteps, FLOW_ID)).toThrow()
    expect(loggerWarnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'publish-invalid-end-step',
        reason: 'end-step-before-self',
      }),
    )
  })

  it('accepts a block confined to one MRF rejection branch', () => {
    const rejection = { approval: REJECTION_BRANCH }
    const block = ifThen('block', 3, { ...rejection, endStepId: 's4' })

    const flowSteps = [
      trigger(1),
      mrfSubmission('mrf', 2),
      block,
      plain('s4', 4, rejection),
    ]

    expect(() => validateFlowBlocks(flowSteps, FLOW_ID)).not.toThrow()
    expect(loggerWarnSpy).not.toHaveBeenCalled()
  })

  it('rejects a marked if-then whose block leaves its rejection branch', () => {
    const block = ifThen('block', 3, {
      approval: REJECTION_BRANCH,
      endStepId: 's4',
    })

    const flowSteps = [
      trigger(1),
      mrfSubmission('mrf', 2),
      block,
      plain('s4', 4),
    ]

    expect(() => validateFlowBlocks(flowSteps, FLOW_ID)).toThrow()
    expect(loggerWarnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'publish-invalid-end-step',
        reason: 'approval-branch-crossed',
      }),
    )
  })

  it('rejects a block whose region contains an mrfSubmission step', () => {
    const block = ifThen('block', 2, { endStepId: 's4' })

    const flowSteps = [
      trigger(1),
      block,
      mrfSubmission('mrf', 3),
      plain('s4', 4),
    ]

    expect(() => validateFlowBlocks(flowSteps, FLOW_ID)).toThrow()
    expect(loggerWarnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'publish-invalid-end-step',
        reason: 'mrf-step-in-region',
      }),
    )
  })

  it('rejects a top-level block whose region reaches into a rejection branch', () => {
    const block = ifThen('block', 2, { endStepId: 's4' })

    const flowSteps = [
      trigger(1),
      block,
      plain('approvalChild', 3, {
        approval: { branch: 'reject', stepId: 'x' },
      }),
      plain('s4', 4),
    ]

    expect(() => validateFlowBlocks(flowSteps, FLOW_ID)).toThrow()
    expect(loggerWarnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'publish-invalid-end-step',
        reason: 'approval-branch-crossed',
      }),
    )
  })

  it('rejects overlapping (nested) new-style blocks', () => {
    const blockB = ifThen('blockB', 2, { endStepId: 's4' })
    const blockC = ifThen('blockC', 3, { endStepId: 's5' })

    const flowSteps = [
      trigger(1),
      blockB,
      blockC,
      plain('s4', 4),
      plain('s5', 5),
    ]

    expect(() => validateFlowBlocks(flowSteps, FLOW_ID)).toThrow()
    expect(loggerWarnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'publish-invalid-end-step',
        reason: 'overlapping-blocks',
      }),
    )
  })
  it('rejects a block fully containing another', () => {
    const flowSteps = [
      trigger(1),
      ifThen('blockB', 2, { endStepId: 's5' }),
      ifThen('blockC', 3, { endStepId: 's4' }),
      plain('s4', 4),
      plain('s5', 5),
    ]

    expect(() => validateFlowBlocks(flowSteps, FLOW_ID)).toThrow()
    expect(loggerWarnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'publish-invalid-end-step',
        reason: 'overlapping-blocks',
      }),
    )
  })
})

// Rule 4
describe(transformIfThenConditions, () => {
  it('collapses a flat AND-list into exactly ONE group (never one-per-row)', () => {
    const oldRows = [
      { field: 'a', is: 'is', condition: 'equals', text: 'a' },
      { field: 'b', is: 'is', condition: 'equals', text: 'b' },
    ]

    const result = transformIfThenConditions({
      branchName: 'Branch 2',
      depth: 0,
      conditions: oldRows,
    })

    // The whole point: AND-ed rows stay together in one OR-group.
    expect(result.conditions).toStrictEqual([{ rows: oldRows }])
    expect(result.conditions as unknown[]).toHaveLength(1)
    // branchName / depth preserved.
    expect(result.branchName).toBe('Branch 2')
    expect(result.depth).toBe(0)
  })

  it('keeps any V1 rows joined with AND in one group', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            field: fc.constantFrom('a', 'b'),
            is: fc.constantFrom('is', 'not'),
            condition: fc.constant('equals'),
            text: fc.constantFrom('a', 'b'),
          }),
          { minLength: 1, maxLength: CONDITION_LIMIT },
        ),
        (rows) => {
          const groups = transformIfThenConditions({ conditions: rows })
            .conditions as unknown as IMultiRowGroup<IConditionRow>[]

          const allRowsPass = rows.every(
            ({ field, is, text }) => (field === text) === (is === 'is'),
          )

          expect(groups).toStrictEqual([{ rows }])
          expect(evaluateConditionGroups(groups)).toBe(allRowsPass)
        },
      ),
    )
  })
})

// Rule 4
describe(transformOnlyContinueIfConditions, () => {
  it('wraps the root condition into one group with one row', () => {
    const result = transformOnlyContinueIfConditions({
      field: '1',
      is: 'is',
      condition: 'equals',
      text: '1',
    })

    expect(result).toStrictEqual({
      conditions: [
        { rows: [{ field: '1', is: 'is', condition: 'equals', text: '1' }] },
      ],
    })
    // Root-level condition keys are moved out.
    expect(result).not.toHaveProperty('field')
    expect(result).not.toHaveProperty('condition')
  })
})

// Rule 4
describe('stepTransformer wiring', () => {
  it('applies the v1→v2 transform at version 1 and is a no-op at version 2', () => {
    const v1 = {
      branchName: 'Branch 2',
      depth: 0,
      conditions: [{ field: 'a', is: 'is', condition: 'equals', text: 'a' }],
    }

    const migrated = transformStepParameters('ifThen', v1, 1)
    expect(migrated.conditions).toStrictEqual([
      { rows: [{ field: 'a', is: 'is', condition: 'equals', text: 'a' }] },
    ])

    expect(transformStepParameters('ifThen', migrated, 2)).toStrictEqual(
      migrated,
    )
  })

  it('wraps a version 1 only-continue-if root row into one group', () => {
    const row = { field: 'a', is: 'not', condition: 'contains', text: 'b' }

    expect(
      transformStepParameters('onlyContinueIf', { ...row, extra: 'kept' }, 1),
    ).toStrictEqual({ extra: 'kept', conditions: [{ rows: [row] }] })
  })
})

// Rule 5
describe(validateConditionGroupParameters, () => {
  const row = { field: 'a', is: 'is', condition: 'equals', text: 'a' }

  const group = (numRows: number) => ({
    rows: Array.from({ length: numRows }, () => row),
  })

  it('accepts a valid grouped payload within the caps', () => {
    expect(() =>
      validateConditionGroupParameters({
        branchName: 'Branch 1',
        depth: 0,
        conditions: [group(1), group(MAX_ROWS_PER_CONDITION_GROUP)],
      }),
    ).not.toThrow()
  })
  it('rejects more than the max number of groups', () => {
    expect(() =>
      validateConditionGroupParameters({
        conditions: Array.from({ length: MAX_CONDITION_GROUPS + 1 }, () =>
          group(1),
        ),
      }),
    ).toThrow(BadUserInputError)
  })
  it('rejects a group with more than the max rows', () => {
    expect(() =>
      validateConditionGroupParameters({
        conditions: [group(MAX_ROWS_PER_CONDITION_GROUP + 1)],
      }),
    ).toThrow(BadUserInputError)
  })

  it('enforces the limits on both condition actions', () => {
    fc.assert(
      fc.property(
        fc
          .oneof(
            fc.constantFrom(CONDITION_LIMIT, CONDITION_LIMIT + 1),
            fc.nat({ max: CONDITION_LIMIT + 4 }),
          )
          .chain((groupCount) =>
            fc.array(
              fc.oneof(
                { weight: 9, arbitrary: fc.nat({ max: CONDITION_LIMIT }) },
                {
                  weight: 1,
                  arbitrary: fc.integer({
                    min: CONDITION_LIMIT + 1,
                    max: CONDITION_LIMIT + 4,
                  }),
                },
              ),
              { minLength: groupCount, maxLength: groupCount },
            ),
          ),
        (rowCounts) => {
          const parameters = { conditions: rowCounts.map(group) }

          const isWithinLimits =
            rowCounts.length <= CONDITION_LIMIT &&
            rowCounts.every((count) => count <= CONDITION_LIMIT)

          const outcomes = [ifThenAction, onlyContinueIfAction].map(
            (action) => {
              try {
                action.validateStepParameters?.(parameters)

                return 'accepted'
              } catch (error) {
                return error instanceof BadUserInputError ? 'rejected' : error
              }
            },
          )

          const expected = isWithinLimits ? 'accepted' : 'rejected'

          expect(outcomes).toStrictEqual([expected, expected])
        },
      ),
    )
  })
})

// Rule 6
describe('inputSchema', () => {
  it.each([true, false])(
    'should only keep the first 500 rows of table input with more than 500 rows for testRun: %s',
    (testRun) => {
      const largeTableInput = {
        rows: Array.from({ length: 10_000 }, (_, i) => ({
          data: { name: `Row ${i}` },
          rowId: `row${i}`,
        })),
        columns: [{ id: 'name', name: 'Name', value: 'name' }],
        inputSource: FOR_EACH_INPUT_SOURCE.TILES,
      }

      const result = inputSchema.safeParse({
        data: largeTableInput,
        testRun,
      })

      assert(result.success === true)

      expect(result.data.items.rows).toHaveLength(500)
      expect(result.data.items.rows[0].data.name).toBe('Row 0')
      expect(result.data.items.rows[499].data.name).toBe('Row 499')
      expect(result.data.items.columns).toHaveLength(1)
      expect(result.data.items.columns[0].id).toBe('name')
      expect(result.data.items.columns[0].name).toBe('Name')
      expect(result.data.items.columns[0].value).toBe('name')
    },
  )
  it.each([true, false])(
    'should only keep the first 500 items of checkbox input with more than 500 items for testRun: %s',
    (testRun) => {
      const result = inputSchema.safeParse({
        data: Array.from({ length: 10_000 }, (_, i) => `item${i}`),
        testRun,
      })

      assert(result.success === true)

      const { inputSource, items } = result.data
      expect(inputSource).toBe(FOR_EACH_INPUT_SOURCE.STRING_ARRAY)
      expect(items).toHaveLength(500)
    },
  )
})

// Rule 6
describe('for-each fan-out cap', () => {
  let enqueueActionJob: MockInstance<typeof actionQueueModule.enqueueActionJob>

  beforeEach(() => {
    enqueueActionJob = vi
      .spyOn(actionQueueModule, 'enqueueActionJob')
      .mockResolvedValue(fromPartial({}))
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('enqueues at most 500 iterations whatever the step output says', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.nat({ max: FOR_EACH_ITEM_LIMIT * 4 }),
        async (iterations) => {
          enqueueActionJob.mockClear()

          await resolveNextStep({
            prepared: fromPartial<PreparedActionExecution>({
              step: {
                id: 'for-each',
                getNextStep: async () =>
                  fromPartial<Step>({
                    id: 'first-in-loop',
                    appKey: 'postman',
                    key: 'sendTransactionalEmail',
                  }),
              },
              flow: { id: 'flow-1' },
              execution: { id: 'execution-1' },
              $: { actionOutput: { data: { raw: { iterations } } } },
              metadata: {},
              testRun: false,
            }),
            runResult: {
              nextStep: { command: 'start-for-each', stepId: 'for-each' },
            },
          })

          expect(enqueueActionJob).toHaveBeenCalledTimes(
            Math.min(iterations, FOR_EACH_ITEM_LIMIT),
          )
        },
      ),
      { numRuns: 30 },
    )
  })
})
