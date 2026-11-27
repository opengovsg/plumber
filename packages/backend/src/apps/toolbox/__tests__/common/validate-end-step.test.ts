import type { IStepConfig } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import type { Transaction } from 'objection'
import { raw } from 'objection'
import type { MockInstance } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import logger from '@/helpers/logger'
import type Flow from '@/models/flow'

import { BLOCK_END_STEP_ID } from '../../common/constants'
import {
  extractSelfEndStepIntent,
  upgradeIfThenV1Blocks,
  validateEndStepWrite,
  validateFlowBlocks,
} from '../../common/validate-end-step'

const stepPatchMocks = vi.hoisted(() => ({
  patchCalls: [] as { id: string; patch: unknown }[],
  deleteCalls: [] as string[],
}))

vi.mock(import('@/models/step'), () => ({
  default: {
    query: () => ({
      findById: (id: string) => ({
        patch: (patch: unknown) => {
          stepPatchMocks.patchCalls.push({ id, patch })

          return Promise.resolve()
        },
        delete: () => {
          stepPatchMocks.deleteCalls.push(id)

          return Promise.resolve()
        },
      }),
    }),
  },
}))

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

describe(validateEndStepWrite, () => {
  let loggerErrorSpy: MockInstance

  beforeEach(() => {
    loggerErrorSpy = vi.spyOn(logger, 'error').mockReturnValue(logger)
    loggerErrorSpy.mockClear()
  })

  afterEach(() => {
    loggerErrorSpy.mockRestore()
  })

  afterEach(() => {
    loggerErrorSpy.mockRestore()
  })

  it('accepts a valid marker over a run of plain steps', () => {
    const block = ifThen('block', 2)
    const flowSteps = [trigger(1), block, plain('s3', 3), plain('s4', 4)]

    expect(() =>
      validateEndStepWrite({
        flowSteps,
        ifThenStepId: 'block',
        endStepId: 's4',
        flowId: FLOW_ID,
      }),
    ).not.toThrow()
    expect(loggerErrorSpy).not.toHaveBeenCalled()
  })

  it('accepts a self-referencing empty block', () => {
    const block = ifThen('block', 2)
    const flowSteps = [trigger(1), block, plain('s3', 3)]

    expect(() =>
      validateEndStepWrite({
        flowSteps,
        ifThenStepId: 'block',
        endStepId: 'block',
        flowId: FLOW_ID,
      }),
    ).not.toThrow()
  })

  it('accepts adjacent (non-overlapping) blocks', () => {
    const blockB = ifThen('blockB', 2)
    const blockC = ifThen('blockC', 4, { endStepId: 's5' })

    const flowSteps = [
      trigger(1),
      blockB,
      plain('s3', 3),
      blockC,
      plain('s5', 5),
    ]

    expect(() =>
      validateEndStepWrite({
        flowSteps,
        ifThenStepId: 'blockB',
        endStepId: 's3',
        flowId: FLOW_ID,
      }),
    ).not.toThrow()
  })

  it('rejects a target that is not an if-then', () => {
    const flowSteps = [trigger(1), plain('notIfThen', 2), plain('s3', 3)]

    expect(() =>
      validateEndStepWrite({
        flowSteps,
        ifThenStepId: 'notIfThen',
        endStepId: 's3',
        flowId: FLOW_ID,
      }),
    ).toThrow()
    expect(loggerErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'end-step-write-rejected',
        reason: 'target-not-if-then',
      }),
    )
  })

  it('rejects a target that is missing from the flow', () => {
    const flowSteps = [trigger(1), ifThen('block', 2)]

    expect(() =>
      validateEndStepWrite({
        flowSteps,
        ifThenStepId: 'ghost',
        endStepId: 'block',
        flowId: FLOW_ID,
      }),
    ).toThrow()
    expect(loggerErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'end-step-write-rejected',
        reason: 'target-not-if-then',
      }),
    )
  })

  it('accepts a block confined to one MRF rejection branch', () => {
    const rejection = { approval: REJECTION_BRANCH }
    const block = ifThen('block', 3, rejection)

    const flowSteps = [
      trigger(1),
      mrfSubmission('mrf', 2),
      block,
      plain('child', 4, rejection),
    ]

    expect(() =>
      validateEndStepWrite({
        flowSteps,
        ifThenStepId: 'block',
        endStepId: 'child',
        flowId: FLOW_ID,
      }),
    ).not.toThrow()
    expect(loggerErrorSpy).not.toHaveBeenCalled()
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

  it('accepts an empty (self-referencing) block in a rejection branch', () => {
    const block = ifThen('block', 3, { approval: REJECTION_BRANCH })
    const flowSteps = [trigger(1), mrfSubmission('mrf', 2), block]

    expect(() =>
      validateEndStepWrite({
        flowSteps,
        ifThenStepId: 'block',
        endStepId: 'block',
        flowId: FLOW_ID,
      }),
    ).not.toThrow()
    expect(loggerErrorSpy).not.toHaveBeenCalled()
  })

  it('rejects an endStep that is not in the flow', () => {
    const block = ifThen('block', 2)
    const flowSteps = [trigger(1), block, plain('s3', 3)]

    expect(() =>
      validateEndStepWrite({
        flowSteps,
        ifThenStepId: 'block',
        endStepId: 'nowhere',
        flowId: FLOW_ID,
      }),
    ).toThrow()
    expect(loggerErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'end-step-write-rejected',
        reason: 'end-step-not-in-flow',
      }),
    )
  })

  it('rejects an endStep positioned before the if-then', () => {
    const block = ifThen('block', 3)
    const flowSteps = [trigger(1), plain('s2', 2), block]

    expect(() =>
      validateEndStepWrite({
        flowSteps,
        ifThenStepId: 'block',
        endStepId: 's2',
        flowId: FLOW_ID,
      }),
    ).toThrow()
    expect(loggerErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'end-step-write-rejected',
        reason: 'end-step-before-self',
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
})

describe(extractSelfEndStepIntent, () => {
  let loggerErrorSpy: MockInstance

  beforeEach(() => {
    loggerErrorSpy = vi.spyOn(logger, 'error').mockReturnValue(logger)
    loggerErrorSpy.mockClear()
  })

  afterEach(() => {
    loggerErrorSpy.mockRestore()
  })

  afterEach(() => {
    loggerErrorSpy.mockRestore()
  })

  it('passes an absent key through unchanged', () => {
    expect(extractSelfEndStepIntent({ stepName: 'kept' })).toStrictEqual({
      config: { stepName: 'kept' },
      wantsSelfEndStep: false,
    })
  })

  it('treats a null/undefined config as absent', () => {
    expect(extractSelfEndStepIntent(null)).toStrictEqual({
      config: {},
      wantsSelfEndStep: false,
    })
    expect(extractSelfEndStepIntent(undefined)).toStrictEqual({
      config: {},
      wantsSelfEndStep: false,
    })
  })

  it('strips the sentinel and signals self-ref intent', () => {
    expect(
      extractSelfEndStepIntent({ stepName: 'kept', endStepId: 'self' }),
    ).toStrictEqual({
      config: { stepName: 'kept' },
      wantsSelfEndStep: true,
    })
  })

  it('rejects a real step id — the id does not exist yet at create time', () => {
    expect(() =>
      extractSelfEndStepIntent({ endStepId: 'some-other-step-id' }),
    ).toThrow()
    expect(loggerErrorSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: 'end-step-write-rejected',
        reason: 'invalid-end-step-sentinel',
      }),
    )
  })
})

describe(validateFlowBlocks, () => {
  let loggerWarnSpy: MockInstance

  beforeEach(() => {
    loggerWarnSpy = vi.spyOn(logger, 'warn').mockReturnValue(logger)
    loggerWarnSpy.mockClear()
  })

  afterEach(() => {
    loggerWarnSpy.mockRestore()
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
})

describe(upgradeIfThenV1Blocks, () => {
  const trx = {} as Transaction

  const flowPositionPatchMocks = {
    patchCalls: [] as { threshold: number; patch: unknown }[],
  }

  // `stepsAfterBlankRemoval` stands in for what a real DB re-fetch would
  // return after the blank-cleanup deletes and compacts positions. Only
  // consulted by tests that actually trigger a cleanup.
  const fakeFlow = (stepsAfterBlankRemoval: Fixture[] = []): Flow =>
    fromPartial<Flow>({
      id: FLOW_ID,
      $relatedQuery: vi.fn<Flow['$relatedQuery']>(() => ({
        orderBy: vi.fn().mockResolvedValue(stepsAfterBlankRemoval),
        where: vi.fn((_column: string, _operator: string, value: number) => ({
          patch: vi.fn((patch: unknown) => {
            flowPositionPatchMocks.patchCalls.push({
              threshold: value,
              patch,
            })

            return Promise.resolve()
          }),
        })),
      })),
    })

  const pinPatch = (endStepId: string) => ({
    config: raw(`jsonb_set(config, '{${BLOCK_END_STEP_ID}}', ?::jsonb)`, [
      JSON.stringify(endStepId),
    ]),
  })

  const shiftPatch = () => ({ position: raw('position - 1') })

  // A leftover blank child from the V1 branch initializer.
  const blank = (id: string, position: number): Fixture => ({
    id,
    position,
    config: {},
  })

  beforeEach(() => {
    stepPatchMocks.patchCalls.length = 0
    stepPatchMocks.deleteCalls.length = 0
    flowPositionPatchMocks.patchCalls.length = 0
  })

  it('does nothing when there are no V1 if-thens', async () => {
    const flowSteps = [
      trigger(1),
      ifThen('v2Block', 2, { endStepId: 's3' }),
      plain('s3', 3),
    ]

    await upgradeIfThenV1Blocks(trx, fakeFlow(), flowSteps)

    expect(stepPatchMocks.patchCalls).toHaveLength(0)
  })

  it('pins every V1 if-then block to its own independently-derived endStep', async () => {
    const ifThenA = ifThen('ifThenA', 2)
    const childA = plain('childA', 3)
    const ifThenB = ifThen('ifThenB', 4)
    const childB = plain('childB', 5)
    const trailing = plain('trailing', 6)
    const flowSteps = [trigger(1), ifThenA, childA, ifThenB, childB, trailing]

    await upgradeIfThenV1Blocks(trx, fakeFlow(), flowSteps)

    expect(stepPatchMocks.patchCalls).toStrictEqual([
      { id: 'ifThenA', patch: pinPatch('childA') },
      { id: 'ifThenB', patch: pinPatch('trailing') },
    ])
  })

  it('excludes steps about to be deleted from consideration', async () => {
    const block = ifThen('block', 2)
    const flowSteps = [trigger(1), block, plain('s3', 3)]

    await upgradeIfThenV1Blocks(trx, fakeFlow(), flowSteps, new Set(['block']))

    expect(stepPatchMocks.patchCalls).toHaveLength(0)
  })

  it('pins a rejection-branch block to its last member inside the branch', async () => {
    const rejection = { approval: REJECTION_BRANCH }
    const block = ifThen('block', 3, rejection)

    const flowSteps = [
      trigger(1),
      mrfSubmission('mrf', 2),
      block,
      plain('rejectChild', 4, rejection),
      mrfSubmission('mrfNext', 5),
      plain('mainAfter', 6),
    ]

    await upgradeIfThenV1Blocks(trx, fakeFlow(), flowSteps)

    expect(stepPatchMocks.patchCalls).toStrictEqual([
      { id: 'block', patch: pinPatch('rejectChild') },
    ])
  })

  it('pins a block whose region ends immediately after it to itself', async () => {
    const block = ifThen('block', 3, { approval: REJECTION_BRANCH })

    const flowSteps = [
      trigger(1),
      mrfSubmission('mrf', 2),
      block,
      plain('topLevel', 4),
    ]

    await upgradeIfThenV1Blocks(trx, fakeFlow(), flowSteps)

    expect(stepPatchMocks.patchCalls).toStrictEqual([
      { id: 'block', patch: pinPatch('block') },
    ])
  })

  it('deletes a lone blank member and self-references the emptied block', async () => {
    const block = ifThen('block', 2)
    const child = blank('child', 3)
    const flowSteps = [trigger(1), block, child]
    const flow = fakeFlow([trigger(1), block])

    await upgradeIfThenV1Blocks(trx, flow, flowSteps)

    expect(stepPatchMocks.deleteCalls).toStrictEqual(['child'])
    expect(flowPositionPatchMocks.patchCalls).toStrictEqual([
      { threshold: 3, patch: shiftPatch() },
    ])
    expect(stepPatchMocks.patchCalls).toStrictEqual([
      { id: 'block', patch: pinPatch('block') },
    ])
  })

  it('deletes a blank member and pins to the surviving real step', async () => {
    const block = ifThen('block', 2)
    const real = plain('real', 3)
    const child = blank('child', 4)
    const flowSteps = [trigger(1), block, real, child]
    const flow = fakeFlow([trigger(1), block, real])

    await upgradeIfThenV1Blocks(trx, flow, flowSteps)

    expect(stepPatchMocks.deleteCalls).toStrictEqual(['child'])
    expect(stepPatchMocks.patchCalls).toStrictEqual([
      { id: 'block', patch: pinPatch('real') },
    ])
  })

  it('deletes multiple blank members in the same block, highest position first', async () => {
    const block = ifThen('block', 2)
    const firstBlank = blank('firstBlank', 3)
    const real = plain('real', 4)
    const secondBlank = blank('secondBlank', 5)
    const flowSteps = [trigger(1), block, firstBlank, real, secondBlank]
    const flow = fakeFlow([trigger(1), block, { ...real, position: 3 }])

    await upgradeIfThenV1Blocks(trx, flow, flowSteps)

    expect(stepPatchMocks.deleteCalls).toStrictEqual([
      'secondBlank',
      'firstBlank',
    ])
    expect(flowPositionPatchMocks.patchCalls).toStrictEqual([
      { threshold: 5, patch: shiftPatch() },
      { threshold: 3, patch: shiftPatch() },
    ])
    expect(stepPatchMocks.patchCalls).toStrictEqual([
      { id: 'block', patch: pinPatch('real') },
    ])
  })

  it('does not delete a blank member the caller already excluded', async () => {
    const block = ifThen('block', 2)
    const child = blank('child', 3)
    const flowSteps = [trigger(1), block, child]
    const flow = fakeFlow()

    await upgradeIfThenV1Blocks(trx, flow, flowSteps, new Set(['child']))

    expect(stepPatchMocks.deleteCalls).toStrictEqual([])
    expect(stepPatchMocks.patchCalls).toStrictEqual([
      { id: 'block', patch: pinPatch('child') },
    ])
  })

  it('re-derives a later block correctly after an earlier blank removal shifts positions', async () => {
    const ifThenA = ifThen('ifThenA', 2)
    const blankA = blank('blankA', 3)
    const ifThenB = ifThen('ifThenB', 4)
    const childB = plain('childB', 5)
    const flowSteps = [trigger(1), ifThenA, blankA, ifThenB, childB]

    const flow = fakeFlow([
      trigger(1),
      ifThenA,
      { ...ifThenB, position: 3 },
      { ...childB, position: 4 },
    ])

    await upgradeIfThenV1Blocks(trx, flow, flowSteps)

    expect(stepPatchMocks.deleteCalls).toStrictEqual(['blankA'])
    expect(stepPatchMocks.patchCalls).toStrictEqual([
      { id: 'ifThenA', patch: pinPatch('ifThenA') },
      { id: 'ifThenB', patch: pinPatch('childB') },
    ])
  })
})
