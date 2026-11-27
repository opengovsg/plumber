import { randomUUID } from 'node:crypto'

import { fromPartial } from '@total-typescript/shoehorn'
import { NotFoundError } from 'objection'
import type { MockInstance } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BadUserInputError } from '@/errors/graphql-errors'
import updateStepPositions from '@/graphql/mutations/update-step-positions'
import logger from '@/helpers/logger'
import type Flow from '@/models/flow'
import Step from '@/models/step'
import User from '@/models/user'
import type Context from '@/types/express/context'

describe('updateStepPositions mutation', () => {
  let testFlow: Flow
  let context: Context
  let steps: Step[]

  const flowInput = () => ({
    updatedAt: new Date(testFlow.updatedAt).getTime().toString(),
  })

  const positionsById = async (): Promise<Record<string, number>> => {
    const rows = await Step.query()
      .where('flow_id', testFlow.id)
      .select('id', 'position')

    return Object.fromEntries(rows.map((row) => [row.id, row.position]))
  }

  beforeEach(async () => {
    const owner = await User.query()
      .findOne({ email: 'tester@open.gov.sg' })
      .throwIfNotFound()

    context = {
      req: null,
      currentUser: owner,
      res: null,
      isAdminOperation: false,
    } as unknown as Context

    testFlow = await owner.$relatedQuery('flows').insertAndFetch({
      name: 'Reorder Flow',
      updatedBy: owner.id,
    })

    steps = fromPartial<Step[]>(
      await testFlow.$relatedQuery('steps').insertAndFetch(
        [
          { appKey: 'formsg', key: 'newSubmission', type: 'trigger' },
          { appKey: 'postman', key: 'sendTransactionalEmail', type: 'action' },
          { appKey: 'tiles', key: 'findSingleRow', type: 'action' },
          { appKey: 'tiles', key: 'findSingleRow', type: 'action' },
          { appKey: 'slack', key: 'findMessage', type: 'action' },
        ].map((step, index) => ({
          ...step,
          type: step.type as 'trigger' | 'action',
          position: index + 1,
          parameters: {},
        })),
      ),
    )
  })

  it('should successfully update step positions', async () => {
    const [trigger, s1, s2, s3, s4] = steps
    const updatedAtBefore = new Date(testFlow.updatedAt).getTime()

    await updateStepPositions(
      {},
      {
        input: {
          stepPositions: [
            { id: s4.id, position: 2, type: 'action' as const },
            { id: s1.id, position: 3, type: 'action' as const },
            { id: s2.id, position: 4, type: 'action' as const },
            { id: s3.id, position: 5, type: 'action' as const },
          ],
          flow: flowInput(),
        },
      },
      context,
    )

    expect(await positionsById()).toStrictEqual({
      [trigger.id]: 1,
      [s4.id]: 2,
      [s1.id]: 3,
      [s2.id]: 4,
      [s3.id]: 5,
    })
    const reloadedFlow = await testFlow.$query()
    expect(new Date(reloadedFlow.updatedAt).getTime()).toBeGreaterThan(
      updatedAtBefore,
    )
  })

  it('should throw an error if the step ids are not found', async () => {
    const input = {
      stepPositions: [
        { id: randomUUID(), position: 2, type: 'action' as const },
      ],
      flow: flowInput(),
    }

    await expect(updateStepPositions({}, { input }, context)).rejects.toThrow(
      NotFoundError,
    )
  })

  it('should throw an error if the steps are not action steps', async () => {
    const [trigger, s1] = steps

    const input = {
      stepPositions: [
        { id: trigger.id, position: 1, type: 'trigger' as const },
        { id: s1.id, position: 2, type: 'action' as const },
      ],
      flow: flowInput(),
    }

    await expect(
      updateStepPositions({}, { input }, context),
    ).rejects.toStrictEqual(
      new BadUserInputError(
        'Failed to update: must update contiguous action steps!',
      ),
    )
  })

  it('should throw an error if the step positions are not contiguous', async () => {
    const [, s1, s2] = steps

    const input = {
      stepPositions: [
        { id: s1.id, position: 2, type: 'action' as const },
        { id: s2.id, position: 4, type: 'action' as const },
      ],
      flow: flowInput(),
    }

    await expect(
      updateStepPositions({}, { input }, context),
    ).rejects.toStrictEqual(
      new BadUserInputError(
        'Failed to update: must update contiguous action steps!',
      ),
    )
  })

  it('should throw an error if the step positions are out of bounds', async () => {
    const [, s1, s2] = steps

    const input = {
      stepPositions: [
        { id: s1.id, position: 5, type: 'action' as const },
        { id: s2.id, position: 6, type: 'action' as const },
      ],
      flow: flowInput(),
    }

    await expect(
      updateStepPositions({}, { input }, context),
    ).rejects.toStrictEqual(
      new BadUserInputError(
        'Failed to update: step positions are out of bounds.',
      ),
    )
  })

  it('should throw an error if the pipe is active', async () => {
    const [, s1, s2] = steps
    await Step.query()
      .where('flow_id', testFlow.id)
      .patch({ status: 'completed' })
    testFlow = await testFlow.$query().patchAndFetch({ active: true })

    const input = {
      stepPositions: [
        { id: s1.id, position: 2, type: 'action' as const },
        { id: s2.id, position: 3, type: 'action' as const },
      ],
      flow: flowInput(),
    }

    await expect(
      updateStepPositions({}, { input }, context),
    ).rejects.toStrictEqual(
      new BadUserInputError(
        'Pipe is active. Cannot update step in active pipe!',
      ),
    )
  })

  it('should throw an error if steps are missing from database', async () => {
    const [, s1] = steps

    const input = {
      stepPositions: [
        { id: s1.id, position: 2, type: 'action' as const },
        { id: randomUUID(), position: 3, type: 'action' as const },
      ],
      flow: flowInput(),
    }

    await expect(
      updateStepPositions({}, { input }, context),
    ).rejects.toStrictEqual(
      new BadUserInputError('Failed to update: steps were not found'),
    )
  })
})

describe('updateStepPositions endStepId repair', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  let testFlow: Flow
  let owner: User
  let context: Context
  let loggerInfoSpy: MockInstance

  const flowInput = () => ({
    updatedAt: new Date(testFlow.updatedAt).getTime().toString(),
  })

  const seedSteps = async (
    specs: {
      key: string | null
      appKey: string | null
      type: 'trigger' | 'action'
      config?: Record<string, any>
      parameters?: Record<string, any>
    }[],
  ): Promise<Step[]> =>
    fromPartial<Promise<Step[]>>(
      testFlow.$relatedQuery('steps').insertAndFetch(
        specs.map((spec, index) => ({
          key: spec.key ?? undefined,
          appKey: spec.appKey ?? undefined,
          type: spec.type,
          position: index + 1,
          parameters: spec.parameters ?? {},
          config: spec.config ?? {},
        })),
      ),
    )

  const reload = async (id: string): Promise<Step> =>
    Step.query().findById(id).throwIfNotFound()

  const wasRepaired = () =>
    loggerInfoSpy.mock.calls.some(
      ([arg]) =>
        arg?.event === 'end-step-repaired' &&
        arg?.mutation === 'updateStepPositions',
    )

  beforeEach(async () => {
    vi.restoreAllMocks()

    owner = (await User.query().findOne({ email: 'tester@open.gov.sg' }))!
    context = {
      req: null,
      currentUser: owner,
      res: null,
      isAdminOperation: false,
    } as unknown as Context

    testFlow = await owner.$relatedQuery('flows').insertAndFetch({
      name: 'Reorder Flow',
      updatedBy: owner.id,
    })

    loggerInfoSpy = vi.spyOn(logger, 'info')
  })

  it('moves the endStep marker to the new highest member after an interior reorder', async () => {
    const [, ifThen, s3, s4, s5] = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'ifThen', appKey: 'toolbox', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    await ifThen.$query().patch({ config: { endStepId: s5.id } })

    // Reorder the block interior [s3, s4, s5] -> [s5, s3, s4].
    await updateStepPositions(
      {},
      {
        input: {
          stepPositions: [
            { id: s5.id, position: 3, type: 'action' as const },
            { id: s3.id, position: 4, type: 'action' as const },
            { id: s4.id, position: 5, type: 'action' as const },
          ],
          flow: flowInput(),
        },
      },
      context,
    )

    expect((await reload(ifThen.id)).config.endStepId).toBe(s4.id)
    expect(wasRepaired()).toBe(true)
  })

  it('leaves the marker untouched when the reorder does not touch the block', async () => {
    const [, ifThen, s3, a4, a5] = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'ifThen', appKey: 'toolbox', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    await ifThen.$query().patch({ config: { endStepId: s3.id } })

    // Reorder two later steps that sit outside the block.
    await updateStepPositions(
      {},
      {
        input: {
          stepPositions: [
            { id: a5.id, position: 4, type: 'action' as const },
            { id: a4.id, position: 5, type: 'action' as const },
          ],
          flow: flowInput(),
        },
      },
      context,
    )

    expect((await reload(ifThen.id)).config.endStepId).toBe(s3.id)
    expect(wasRepaired()).toBe(false)
  })

  it('pins a legacy block, then repairs its marker after an interior reorder', async () => {
    const [, legacy, s3, s4] = await seedSteps([
      { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
      { key: 'ifThen', appKey: 'toolbox', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
      { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
    ])

    await updateStepPositions(
      {},
      {
        input: {
          stepPositions: [
            { id: s4.id, position: 3, type: 'action' as const },
            { id: s3.id, position: 4, type: 'action' as const },
          ],
          flow: flowInput(),
        },
      },
      context,
    )

    expect((await reload(legacy.id)).config.endStepId).toBe(s3.id)
    expect(wasRepaired()).toBe(true)
  })

  describe('opportunistic if-then V1 upgrade', () => {
    // Both if-thens are legacy. Dragging ifThenB's block to before ifThenA's
    // reproduces the original bug: without pinning ifThenA's extent before
    // the drag, re-deriving it afterward (once it's the last if-then) would
    // silently balloon to include `trailing`.
    const seedTwoBlockFlow = async () =>
      seedSteps([
        { key: 'newSubmission', appKey: 'formsg', type: 'trigger' },
        { key: 'ifThen', appKey: 'toolbox', type: 'action' },
        { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
        { key: 'ifThen', appKey: 'toolbox', type: 'action' },
        { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
        { key: 'sendTransactionalEmail', appKey: 'postman', type: 'action' },
      ])

    const swapBlocksInput = (
      ifThenB: Step,
      childB: Step,
      ifThenA: Step,
      childA: Step,
    ) => ({
      stepPositions: [
        { id: ifThenB.id, position: 2, type: 'action' as const },
        { id: childB.id, position: 3, type: 'action' as const },
        { id: ifThenA.id, position: 4, type: 'action' as const },
        { id: childA.id, position: 5, type: 'action' as const },
      ],
      flow: flowInput(),
    })

    it('pins both legacy blocks to their pre-reorder extents so the drag does not absorb the trailing step', async () => {
      const [, ifThenA, childA, ifThenB, childB, trailing] =
        await seedTwoBlockFlow()

      await updateStepPositions(
        {},
        { input: swapBlocksInput(ifThenB, childB, ifThenA, childA) },
        context,
      )

      // ifThenA's block stays pinned to just childA. `trailing` is not
      // absorbed into it, even though ifThenA is now the last if-then.
      expect((await reload(ifThenA.id)).config.endStepId).toBe(childA.id)
      expect((await reload(ifThenB.id)).config.endStepId).toBeDefined()
      expect((await reload(trailing.id)).config.endStepId).toBeUndefined()
    })
  })
})
