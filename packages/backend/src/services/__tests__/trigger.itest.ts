import { randomUUID } from 'node:crypto'

import type { Knex } from 'knex'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import Execution from '@/models/execution'
import Flow from '@/models/flow'
import type Step from '@/models/step'
import User from '@/models/user'

import { processTrigger } from '../trigger'

const insertTriggerStep = async (appKey: 'formsg' | 'gathersg') => {
  const user = await User.query()
    .findOne({ email: 'tester@open.gov.sg' })
    .throwIfNotFound()

  const flow = await Flow.query().insertGraphAndFetch({
    userId: user.id,
    name: `${appKey} trigger flow`,
    steps: [
      {
        appKey,
        key: 'newSubmission',
        type: 'trigger',
        position: 1,
        status: 'completed',
      },
    ],
  })

  return flow.steps[0]
}

// Takes the advisory lock in another open transaction, as a concurrent request does while it checks for duplicates.
const holdAdvisoryLock = async (flowId: string, internalId: string) => {
  const trx = await Execution.knex().transaction()

  await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?), hashtext(?))', [
    flowId,
    internalId,
  ])

  return trx
}

const countExecutions = async (flowId: string, internalId: string) =>
  await Execution.query()
    .where({ flow_id: flowId, internal_id: internalId })
    .resultSize()

describe(processTrigger, () => {
  let lockHolder: Knex.Transaction | undefined

  afterEach(async () => {
    await lockHolder?.rollback()
    lockHolder = undefined
  })

  it('should prevent duplicate executions from concurrent requests', async () => {
    const step = await insertTriggerStep('formsg')
    const internalId = randomUUID()

    const triggerItem = {
      raw: { formId: 'test-form-id' },
      meta: { internalId },
    }

    const options = {
      flowId: step.flowId,
      stepId: step.id,
      triggerItem,
      testRun: false,
    }

    lockHolder = await holdAdvisoryLock(step.flowId, internalId)
    const rejectedResult = await processTrigger(options)
    await lockHolder.rollback()
    lockHolder = undefined

    const successfulResult = await processTrigger(options)

    // Verify that only one execution was created
    await expect(countExecutions(step.flowId, internalId)).resolves.toBe(1)

    // Verify that one request got the execution and the other was rejected
    expect(rejectedResult).toStrictEqual({
      flowId: step.flowId,
      stepId: step.id,
      executionId: null,
      executionStep: null,
      shouldExecute: false,
    })

    // Verify that the execution IDs match for the successful request
    expect(successfulResult).toMatchObject({
      shouldExecute: true,
      executionStep: {
        executionId: successfulResult.executionId,
        dataOut: triggerItem.raw,
      },
    })
  })

  it('should not create a second execution for a submission that already has one', async () => {
    const step = await insertTriggerStep('formsg')
    const internalId = randomUUID()

    const options = {
      flowId: step.flowId,
      stepId: step.id,
      triggerItem: {
        raw: { formId: 'test-form-id' },
        meta: { internalId },
      },
      testRun: false,
    }

    const firstResult = await processTrigger(options)
    const duplicateResult = await processTrigger(options)

    await expect(countExecutions(step.flowId, internalId)).resolves.toBe(1)
    expect(duplicateResult).toStrictEqual({
      flowId: step.flowId,
      stepId: step.id,
      executionId: firstResult.executionId,
      executionStep: null,
      shouldExecute: false,
    })
  })

  describe('GatherSG', () => {
    let step: Step
    let caseUuid: string

    beforeEach(async () => {
      caseUuid = randomUUID()
      step = await insertTriggerStep('gathersg')
    })

    const buildTriggerItem = (internalId: string) => ({
      raw: {
        app: 'gathersg',
        data: {
          type: 'case',
          case: { uuid: caseUuid },
          updatedBy: { email: 'user@tech.gov.sg', name: 'Test User' },
        },
      },
      meta: { internalId },
    })

    it('should allow user triggered workflow to execute for GatherSG', async () => {
      const result = await processTrigger({
        flowId: step.flowId,
        stepId: step.id,
        triggerItem: buildTriggerItem(
          `${caseUuid}-${new Date().toISOString()}`,
        ),
        testRun: false,
      })

      expect(result.shouldExecute).toBeTruthy()
    })

    it('should prevent duplicate executions with same internal ID for GatherSG', async () => {
      const internalId = `${caseUuid}-${new Date().toISOString()}`

      const options = {
        flowId: step.flowId,
        stepId: step.id,
        triggerItem: buildTriggerItem(internalId),
        testRun: false,
      }

      lockHolder = await holdAdvisoryLock(step.flowId, internalId)
      const rejectedResult = await processTrigger(options)
      await lockHolder.rollback()
      lockHolder = undefined

      const successfulResult = await processTrigger(options)

      // Verify that only one execution was created
      await expect(countExecutions(step.flowId, internalId)).resolves.toBe(1)

      // Verify that the rejected request (failed to acquire lock) has null execution
      expect(rejectedResult).toStrictEqual({
        flowId: step.flowId,
        stepId: step.id,
        executionId: null,
        executionStep: null,
        shouldExecute: false,
      })

      // Verify that the successful request has an execution step
      expect(successfulResult.executionStep?.executionId).toBe(
        successfulResult.executionId,
      )
      expect(successfulResult.shouldExecute).toBeTruthy()
    })
  })
})
