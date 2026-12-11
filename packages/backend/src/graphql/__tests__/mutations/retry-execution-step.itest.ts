import { randomUUID } from 'node:crypto'

import { JobPro, WorkerPro } from '@taskforcesh/bullmq-pro'
import type { MockInstance } from 'vitest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import retryExecutionStep from '@/graphql/mutations/retry-execution-step'
import Execution from '@/models/execution'
import ExecutionStep from '@/models/execution-step'
import Flow from '@/models/flow'
import FlowCollaborator from '@/models/flow-collaborators'
import Step from '@/models/step'
import type User from '@/models/user'
import * as actionQueue from '@/queues/action'
import type Context from '@/types/express/context'

import { generateMockUser } from './flow.mock'
import { generateMockContext } from './tiles/table.mock'

describe('retryExecutionStep mutation', () => {
  let context: Context
  let owner: User
  let editor: User
  let viewer: User
  let nonCollaborator: User
  let mockFlow: Flow
  let mockExecution: Execution
  let mockExecutionStep: ExecutionStep
  let mockStep: Step
  let getActionJobSpy: MockInstance<typeof actionQueue.getActionJob>
  let jobId: string

  let genericInputParams: { executionStepId: string }

  const mockJobData = {
    flowId: 'mock-flow-id',
    executionId: 'mock-execution-id',
    stepId: 'mock-step-id',
  }

  // A real job in the main action queue, moved to the failed state the way a worker would.
  const addActionJob = async ({
    failed,
  }: {
    failed: boolean
  }): Promise<string> => {
    const id = randomUUID()
    const queue = actionQueue.mainActionQueue
    await queue.add('retry-test', mockJobData, { jobId: id })

    if (failed) {
      const worker = new WorkerPro(queue.name, null, {
        connection: queue.opts.connection,
        prefix: queue.opts.prefix,
      })

      const token = randomUUID()
      const job = await worker.getNextJob(token)
      await job?.moveToFailed(new Error('step failed'), token)
      await worker.close()
    }

    return id
  }

  const loadJob = () => actionQueue.mainActionQueue.getJob(jobId)

  const jobState = async () => {
    const job = await loadJob()

    return job?.getState()
  }

  const jobData = async () => {
    const job = await loadJob()

    return job?.data
  }

  beforeEach(async () => {
    jobId = await addActionJob({ failed: true })
    getActionJobSpy = vi.spyOn(actionQueue, 'getActionJob')

    context = await generateMockContext()
    owner = context.currentUser

    // Create test users
    editor = await generateMockUser('editor')
    viewer = await generateMockUser('viewer')
    nonCollaborator = await generateMockUser('nonCollaborator')

    // Create test flow
    mockFlow = await Flow.query().insert({
      id: randomUUID(),
      name: 'Test Flow',
      userId: owner.id,
      active: false,
    })

    // Create test step
    mockStep = await Step.query().insert({
      id: randomUUID(),
      key: 'sendTransactionalEmail',
      appKey: 'postman',
      type: 'action',
      flowId: mockFlow.id,
      position: 1,
      parameters: {},
      status: 'completed',
    })

    // Create test execution
    mockExecution = await Execution.query().insert({
      id: randomUUID(),
      flowId: mockFlow.id,
      testRun: false,
      internalId: 'test-execution-1',
      status: 'failure',
    })

    // Create test execution step
    mockExecutionStep = await ExecutionStep.query().insert({
      id: randomUUID(),
      executionId: mockExecution.id,
      stepId: mockStep.id,
      dataIn: {},
      dataOut: {},
      errorDetails: { message: 'Test error' },
      status: 'failure',
      appKey: 'postman',
      jobId,
      key: 'sendTransactionalEmail',
      metadata: {},
    })

    // Create collaborators
    await FlowCollaborator.query().insert([
      {
        flowId: mockFlow.id,
        userId: editor.id,
        role: 'editor',
        updatedBy: owner.id,
      },
      {
        flowId: mockFlow.id,
        userId: viewer.id,
        role: 'viewer',
        updatedBy: owner.id,
      },
    ])

    genericInputParams = {
      executionStepId: mockExecutionStep.id,
    }
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  describe('authorization tests', () => {
    it('should allow owner to retry execution step successfully', async () => {
      const result = await retryExecutionStep(
        {},
        { input: genericInputParams },
        context,
      )

      expect(result).toBeTruthy()
      expect(getActionJobSpy).toHaveBeenCalledWith(jobId)
      await expect(jobState()).resolves.toBe('waiting')
    })

    it('should allow editor to retry execution step successfully', async () => {
      context.currentUser = editor

      const result = await retryExecutionStep(
        {},
        { input: genericInputParams },
        context,
      )

      expect(result).toBeTruthy()
      expect(getActionJobSpy).toHaveBeenCalledWith(jobId)
      await expect(jobState()).resolves.toBe('waiting')
    })

    it('should reject viewer from retrying execution step', async () => {
      context.currentUser = viewer

      await expect(
        retryExecutionStep({}, { input: genericInputParams }, context),
      ).rejects.toThrow(Error)
    })

    it('should reject non-collaborator from retrying execution step', async () => {
      context.currentUser = nonCollaborator

      await expect(
        retryExecutionStep({}, { input: genericInputParams }, context),
      ).rejects.toThrow(Error)
    })
  })

  describe('execution step validation', () => {
    it('should throw error when execution step is not found', async () => {
      const input = {
        executionStepId: randomUUID(), // Non-existent ID
      }

      await expect(retryExecutionStep({}, { input }, context)).rejects.toThrow(
        'Execution step not found',
      )
    })

    it('should throw error when execution step has no job_id', async () => {
      // Update execution step to have no job_id
      await mockExecutionStep.$query().patch({ jobId: null })

      await expect(
        retryExecutionStep({}, { input: genericInputParams }, context),
      ).rejects.toThrow('Execution step not found')
    })

    it('should throw error when execution step status is not failure', async () => {
      // Update execution step to have success status
      await mockExecutionStep.$query().patch({ status: 'success' })

      await expect(
        retryExecutionStep({}, { input: genericInputParams }, context),
      ).rejects.toThrow('Execution step not found')
    })
  })

  describe('job handling', () => {
    it('should throw error when job is not found or expired', async () => {
      await mockExecutionStep.$query().patch({ jobId: randomUUID() })

      await expect(
        retryExecutionStep({}, { input: genericInputParams }, context),
      ).rejects.toThrow('Job not found or has expired')

      // Verify that job_id was removed from execution step
      const updatedExecutionStep = await ExecutionStep.query().findById(
        mockExecutionStep.id,
      )

      expect(updatedExecutionStep!.jobId).toBeNull()
    })

    it('should retry job successfully when job exists', async () => {
      const input = {
        executionStepId: mockExecutionStep.id,
      }

      const result = await retryExecutionStep({}, { input }, context)

      expect(result).toBeTruthy()
      expect(getActionJobSpy).toHaveBeenCalledWith(jobId)
      await expect(jobState()).resolves.toBe('waiting')
    })

    it('should stamp retryTimestamp on the job before calling retry', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(123_456_789)

      const updateData = vi.spyOn(JobPro.prototype, 'updateData')
      const retry = vi.spyOn(JobPro.prototype, 'retry')

      await retryExecutionStep({}, { input: genericInputParams }, context)

      await expect(jobData()).resolves.toStrictEqual({
        ...mockJobData,
        retryTimestamp: 123_456_789,
      })
      expect(updateData.mock.invocationCallOrder[0]).toBeLessThan(
        retry.mock.invocationCallOrder[0],
      )
    })

    it('should revert the retryTimestamp stamp if job.retry() throws', async () => {
      // BullMQ refuses to retry a job that has not failed.
      jobId = await addActionJob({ failed: false })
      await mockExecutionStep.$query().patch({ jobId })
      const updateData = vi.spyOn(JobPro.prototype, 'updateData')

      await expect(
        retryExecutionStep({}, { input: genericInputParams }, context),
      ).rejects.toThrow(/is not in the failed state/u)

      expect(updateData).toHaveBeenNthCalledWith(1, {
        ...mockJobData,
        retryTimestamp: expect.any(Number),
      })
      expect(updateData).toHaveBeenNthCalledWith(2, mockJobData)
      await expect(jobData()).resolves.toStrictEqual(mockJobData)
    })
  })

  describe('execution status updates', () => {
    it('should set execution status to null after successful retry', async () => {
      await retryExecutionStep({}, { input: genericInputParams }, context)

      const updatedExecution = await Execution.query().findById(
        mockExecution.id,
      )

      expect(updatedExecution!.status).toBeNull()
    })
  })

  describe('for each handling', () => {
    it('should handle execution step with iteration metadata', async () => {
      // Update execution step to have iteration metadata
      await mockExecutionStep.$query().patch({
        metadata: { iteration: 1 },
      })

      const patchIterationStatusSpy = vi.spyOn(
        ExecutionStep,
        'patchIterationStatus',
      )

      const result = await retryExecutionStep(
        {},
        { input: genericInputParams },
        context,
      )

      expect(result).toBeTruthy()
      expect(patchIterationStatusSpy).toHaveBeenCalledWith(
        mockExecution.id,
        1,
        null,
      )
    })

    it('should not call patchIterationStatus when no iteration metadata', async () => {
      const patchIterationStatusSpy = vi.spyOn(
        ExecutionStep,
        'patchIterationStatus',
      )

      await retryExecutionStep({}, { input: genericInputParams }, context)

      expect(patchIterationStatusSpy).not.toHaveBeenCalled()
    })
  })
})
