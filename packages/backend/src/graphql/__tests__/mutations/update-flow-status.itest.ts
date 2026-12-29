import { randomUUID } from 'node:crypto'

import { NotFoundError } from 'objection'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import cronTimes from '@/apps/scheduler/common/cron-times'
import {
  TOOLBOX_ACTIONS,
  TOOLBOX_APP_KEY,
} from '@/apps/toolbox/common/constants'
import { BadUserInputError } from '@/errors/graphql-errors'
import { UserFacingError } from '@/errors/user-facing-error'
import updateFlowStatus from '@/graphql/mutations/update-flow-status'
import {
  REMOVE_AFTER_7_DAYS_OR_50_JOBS,
  REMOVE_AFTER_30_DAYS,
} from '@/helpers/default-job-configuration'
import logger from '@/helpers/logger'
import Connection from '@/models/connection'
import Flow from '@/models/flow'
import Step from '@/models/step'
import type User from '@/models/user'
import flowQueue from '@/queues/flow'
import type Context from '@/types/express/context'

import { generateMockCollaborator, generateMockUser } from './flow.mock'
import { generateMockContext } from './tiles/table.mock'

interface StepSpec {
  appKey: string
  key: string
  type?: 'trigger' | 'action'
  position?: number
  parameters?: Record<string, unknown>
  config?: Record<string, unknown>
}

const SCHEDULER_TRIGGER: StepSpec = {
  appKey: 'scheduler',
  key: 'everyHour',
  type: 'trigger',
}

const WEBHOOK_TRIGGER: StepSpec = {
  appKey: 'webhook',
  key: 'catchRawWebhook',
  type: 'trigger',
}

const HTTP_ACTION: StepSpec = { appKey: 'custom-api', key: 'httpRequest' }

const FOR_EACH: StepSpec = {
  appKey: TOOLBOX_APP_KEY,
  key: TOOLBOX_ACTIONS.FOR_EACH,
}

const IF_THEN: StepSpec = {
  appKey: TOOLBOX_APP_KEY,
  key: TOOLBOX_ACTIONS.IF_THEN,
}

const STALE_FLOW_MESSAGE =
  'This Pipe has been edited by another user. Please refresh the page to see the latest changes and try again.'

describe(updateFlowStatus, () => {
  let context: Context
  let owner: User
  let editor: User
  let viewer: User
  let nonCollaborator: User
  let flowId: string

  const seedFlow = async (
    specs: StepSpec[] = [SCHEDULER_TRIGGER, HTTP_ACTION],
  ): Promise<Step[]> => {
    const steps = await Step.query().insertAndFetch(
      specs.map((spec, index) => ({
        flowId,
        appKey: spec.appKey,
        key: spec.key,
        type: spec.type ?? 'action',
        position: spec.position ?? index + 1,
        status: 'completed' as const,
        parameters: spec.parameters ?? {},
        config: spec.config ?? {},
      })),
    )

    return steps as unknown as Step[]
  }

  const loadFlow = () => Flow.query().findById(flowId).throwIfNotFound()

  // Bypasses the mutation so a test can start from a published pipe.
  const markActive = async () => {
    const flow = await loadFlow()
    await flow.$query().patch({
      active: true,
      publishedAt: new Date().toISOString(),
    })
  }

  const setStatus = async (
    active: boolean,
    { as = owner, updatedAt }: { as?: User; updatedAt?: string } = {},
  ) => {
    const flow = await loadFlow()

    return updateFlowStatus(
      {},
      {
        input: {
          id: flowId,
          active,
          updatedAt: updatedAt ?? String(new Date(flow.updatedAt).getTime()),
        },
      },
      { ...context, currentUser: as },
    )
  }

  const flowRepeatableJob = async () => {
    const jobs = await flowQueue.getRepeatableJobs()

    return jobs.find((job) => job.key.startsWith(`flow-${flowId}`))
  }

  beforeEach(async () => {
    context = await generateMockContext()
    owner = context.currentUser

    flowId = randomUUID()
    await Flow.query().insert({
      id: flowId,
      name: 'Test Flow',
      userId: owner.id,
      active: false,
    })

    editor = await generateMockUser('editor')
    viewer = await generateMockUser('viewer')
    nonCollaborator = await generateMockUser('nonCollaborator')

    await generateMockCollaborator(flowId, editor.id, owner.id, 'editor')
    await generateMockCollaborator(flowId, viewer.id, owner.id, 'viewer')
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns the flow without changes if the active status did not change', async () => {
    await seedFlow()
    await markActive()
    const before = await loadFlow()

    const result = await setStatus(true)

    expect(result).toMatchObject({ active: true })
    expect((await loadFlow()).updatedAt).toStrictEqual(before.updatedAt)
    expect(await flowRepeatableJob()).toBeUndefined()
  })

  it('throws an error when activating a flow with non-contiguous step positions', async () => {
    await seedFlow([SCHEDULER_TRIGGER, { ...HTTP_ACTION, position: 3 }])

    await expect(setStatus(true)).rejects.toThrow(
      'Step positions are out of order.',
    )
  })

  it('throws an error when publishing a flow with more than one for-each step', async () => {
    await seedFlow([SCHEDULER_TRIGGER, FOR_EACH, FOR_EACH])

    await expect(setStatus(true)).rejects.toThrow(
      'Flow must have exactly one for-each step.',
    )
  })

  it('throws an error when publishing a flow with 2 for-each step in the same branch', async () => {
    const approval = { branch: 'reject', stepId: 'mrf1' }
    await seedFlow([
      SCHEDULER_TRIGGER,
      { ...FOR_EACH, config: { approval } },
      { ...FOR_EACH, config: { approval } },
    ])

    await expect(setStatus(true)).rejects.toThrow(
      'Flow must have exactly one for-each step.',
    )
  })

  it('should not throw an error when publishing a flow with 2 for-each step in different branches', async () => {
    await seedFlow([
      SCHEDULER_TRIGGER,
      FOR_EACH,
      {
        ...FOR_EACH,
        config: { approval: { branch: 'reject', stepId: 'mrf1' } },
      },
    ])

    await expect(setStatus(true)).resolves.not.toThrow()
  })

  it('throws when publishing a flow with an empty (self-referencing) if-then block', async () => {
    const [, block] = await seedFlow([SCHEDULER_TRIGGER, IF_THEN, HTTP_ACTION])
    await block.$query().patch({ config: { endStepId: block.id } })

    await expect(setStatus(true)).rejects.toThrow('If-then block has no steps')
  })

  it('throws when publishing a flow with a dangling if-then marker', async () => {
    const [, block] = await seedFlow([SCHEDULER_TRIGGER, IF_THEN, HTTP_ACTION])
    await block.$query().patch({ config: { endStepId: randomUUID() } })

    await expect(setStatus(true)).rejects.toThrow(
      'If-then block is misconfigured',
    )
  })

  it('publishes a flow with a valid non-empty if-then block', async () => {
    const [, block, child] = await seedFlow([
      SCHEDULER_TRIGGER,
      IF_THEN,
      HTTP_ACTION,
    ])

    await block.$query().patch({ config: { endStepId: child.id } })

    await expect(setStatus(true)).resolves.not.toThrow()
  })

  it('activates the flow and enqueues a job for non-webhook triggers', async () => {
    await seedFlow()

    const result = await setStatus(true)

    const flow = await loadFlow()
    expect(flow.active).toBe(true)
    expect(flow.publishedAt).not.toBeNull()
    expect(flow.updatedBy).toBe(owner.id)
    expect(result).toMatchObject({ id: flowId })

    // The custom repeat key lets unpublish find the job across bullmq versions.
    const repeatable = await flowRepeatableJob()
    expect(repeatable?.pattern).toBe(cronTimes.everyHourExcludingWeekends)

    const [delayed] = await flowQueue.getDelayed()
    expect(delayed.name).toBe(`flow-${flowId}`)
    expect(delayed.data).toStrictEqual({ flowId })
    expect(delayed.opts.removeOnComplete).toStrictEqual(
      REMOVE_AFTER_7_DAYS_OR_50_JOBS,
    )
    expect(delayed.opts.removeOnFail).toStrictEqual(REMOVE_AFTER_30_DAYS)
  })

  it('deactivates the flow and removes the repeatable job for non-webhook triggers', async () => {
    await seedFlow()
    await setStatus(true)
    expect(await flowRepeatableJob()).toBeDefined()

    await setStatus(false)

    const flow = await loadFlow()
    expect(flow.active).toBe(false)
    expect(flow.publishedAt).toBeNull()
    expect(await flowRepeatableJob()).toBeUndefined()
  })

  it('rejects publishing when the scheduler hour is invalid', async () => {
    await seedFlow([
      { ...SCHEDULER_TRIGGER, key: 'everyDay', parameters: { hour: 24 } },
      HTTP_ACTION,
    ])

    await expect(setStatus(true)).rejects.toThrow(UserFacingError)

    const flow = await loadFlow()
    expect(flow.active).toBe(false)
    expect(flow.publishedAt).toBeNull()
    expect(await flowRepeatableJob()).toBeUndefined()
  })

  it('still unpublishes when the scheduler hour is invalid', async () => {
    await seedFlow([
      { ...SCHEDULER_TRIGGER, key: 'everyDay', parameters: { hour: 24 } },
      HTTP_ACTION,
    ])
    await markActive()
    await flowQueue.add(
      `flow-${flowId}`,
      { flowId },
      { repeat: { pattern: cronTimes.everyHour, key: `flow-${flowId}` } },
    )
    expect(await flowRepeatableJob()).toBeDefined()

    await setStatus(false)

    const flow = await loadFlow()
    expect(flow.active).toBe(false)
    expect(flow.publishedAt).toBeNull()
    expect(await flowRepeatableJob()).toBeUndefined()
  })

  it('does not perform any queue actions when the trigger type is webhook on activation', async () => {
    await seedFlow([WEBHOOK_TRIGGER, HTTP_ACTION])

    await setStatus(true)

    expect((await loadFlow()).active).toBe(true)
    expect(await flowQueue.getRepeatableJobs()).toStrictEqual([])
  })

  it('does not perform any queue actions when the trigger type is webhook on deactivation', async () => {
    await seedFlow([WEBHOOK_TRIGGER, HTTP_ACTION])
    await markActive()
    const getRepeatableJobsSpy = vi.spyOn(flowQueue, 'getRepeatableJobs')

    await setStatus(false)

    expect((await loadFlow()).active).toBe(false)
    expect(getRepeatableJobsSpy).not.toHaveBeenCalled()
  })

  describe('step connections', () => {
    const seedFlowWithConnection = async () => {
      const connection = await Connection.query().insertAndFetch({
        userId: owner.id,
        key: 'custom-api',
        formattedData: { screenName: 'Test connection' },
        verified: true,
      })

      const steps = await seedFlow()
      const actionStep = steps.find((step) => step.type === 'action')

      if (!actionStep) {
        throw new Error('Seeded flow has no action step')
      }

      await Step.query()
        .findById(actionStep.id)
        .patch({ connectionId: connection.id })

      return connection
    }

    it('publishes when every step connection is live', async () => {
      await seedFlowWithConnection()

      const result = await setStatus(true)

      expect(result).toMatchObject({ id: flowId, active: true })
      expect(await flowRepeatableJob()).toBeDefined()
    })

    it('rejects publishing when a step connection is deleted', async () => {
      const connection = await seedFlowWithConnection()
      await Connection.query().findById(connection.id).delete()

      await expect(setStatus(true)).rejects.toThrow(
        'This pipe uses a connection that has been deleted. Switch the step to another connection before publishing.',
      )

      expect((await loadFlow()).active).toBe(false)
      expect(await flowRepeatableJob()).toBeUndefined()
    })

    it('publishes when a deleted connection belongs to the previous app of a step', async () => {
      const connection = await seedFlowWithConnection()
      await Step.query()
        .where({ flow_id: flowId, type: 'action' })
        .patch({ appKey: 'tiles', key: 'createTileRow' })
      await Connection.query().findById(connection.id).delete()

      const result = await setStatus(true)

      expect(result).toMatchObject({ id: flowId, active: true })
      expect(await flowRepeatableJob()).toBeDefined()
    })

    it('still unpublishes when a step connection is deleted', async () => {
      const connection = await seedFlowWithConnection()
      await setStatus(true)
      await Connection.query().findById(connection.id).delete()

      const result = await setStatus(false)

      expect(result).toMatchObject({ id: flowId, active: false })
      expect(await flowRepeatableJob()).toBeUndefined()
    })
  })

  describe('access control', () => {
    it('should allow owner to update flow status', async () => {
      await seedFlow()

      await setStatus(true, { as: owner })

      const flow = await loadFlow()
      expect(flow.active).toBe(true)
      expect(flow.updatedBy).toBe(owner.id)
    })

    it('should allow editor to update flow status', async () => {
      await seedFlow()

      await setStatus(true, { as: editor })

      const flow = await loadFlow()
      expect(flow.active).toBe(true)
      expect(flow.updatedBy).toBe(editor.id)
    })

    it('should not allow viewer to update flow status', async () => {
      await seedFlow()

      await expect(setStatus(true, { as: viewer })).rejects.toThrow(
        NotFoundError,
      )
    })

    it('should not allow non-collaborator to update flow status', async () => {
      await seedFlow()

      await expect(setStatus(true, { as: nonCollaborator })).rejects.toThrow(
        NotFoundError,
      )
    })
  })

  describe('collaboration', () => {
    it('should allow update to status if flow is up to date', async () => {
      await seedFlow()
      const assertSpy = vi.spyOn(Flow.prototype, 'assertNotUpdatedSince')
      const updatedAt = String(new Date((await loadFlow()).updatedAt).getTime())

      await setStatus(true, { as: editor, updatedAt })

      expect(assertSpy).toHaveBeenCalledWith(updatedAt, editor.id)
      expect((await loadFlow()).updatedBy).toBe(editor.id)
    })

    it('should not allow update to status if flow is not up to date', async () => {
      await seedFlow()

      const staleUpdatedAt = String(
        new Date((await loadFlow()).updatedAt).getTime() - 1000,
      )

      await expect(
        setStatus(true, { as: editor, updatedAt: staleUpdatedAt }),
      ).rejects.toStrictEqual(new BadUserInputError(STALE_FLOW_MESSAGE))
      expect((await loadFlow()).active).toBe(false)
    })
  })

  describe('transaction rollback', () => {
    it('rolls back the DB write when flowQueue.add fails during publish', async () => {
      await seedFlow()
      // oxlint-disable-next-line landmines-testing/no-test-doubles -- simulates a Redis outage mid-publish
      vi.spyOn(flowQueue, 'add').mockRejectedValue(new Error('queue down'))

      await expect(setStatus(true)).rejects.toThrow('queue down')

      const flow = await loadFlow()
      expect(flow.active).toBe(false)
      expect(flow.publishedAt).toBeNull()
    })

    it('rolls back the DB write when removeRepeatableByKey fails during unpublish', async () => {
      await seedFlow()
      await setStatus(true)
      // oxlint-disable-next-line landmines-testing/no-test-doubles -- simulates a Redis outage mid-unpublish
      vi.spyOn(flowQueue, 'removeRepeatableByKey').mockRejectedValue(
        new Error('queue down'),
      )

      await expect(setStatus(false)).rejects.toThrow('queue down')

      const flow = await loadFlow()
      expect(flow.active).toBe(true)
      expect(flow.publishedAt).not.toBeNull()
    })

    it('logs a warning and does not call removeRepeatableByKey when no repeatable job is found on unpublish', async () => {
      await seedFlow()
      await markActive()
      // A job for another pipe must not match this pipe's `flow-<id>` prefix.
      await flowQueue.add(
        'flow-someone-else',
        { flowId: 'someone-else' },
        { repeat: { pattern: '0 * * * *', key: 'flow-someone-else' } },
      )
      const warnSpy = vi.spyOn(logger, 'warn')
      const removeSpy = vi.spyOn(flowQueue, 'removeRepeatableByKey')

      await setStatus(false)

      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          message: `Bug: No repeatable job found for flow ${flowId} when trying to remove repeatable job upon unpublishing.`,
          flowId,
          jobName: `flow-${flowId}`,
        }),
      )
      expect(removeSpy).not.toHaveBeenCalled()
      expect((await loadFlow()).active).toBe(false)
    })
  })
})
