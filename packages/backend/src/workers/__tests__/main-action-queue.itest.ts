import { randomUUID } from 'node:crypto'

import type { GraphQLResolveInfo } from 'graphql'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import { MAIN_ACTION_FLOW_CONCURRENCY } from '@/config/workers'
import type { AdminMutation } from '@/graphql/__generated__/types.generated'
import { MAIN_QUEUE_ADMIN_APP_KEY } from '@/graphql/admin/helpers/get-admin-action-queue'
import pauseGroup from '@/graphql/admin/mutations/pause-group'
import resumeGroup from '@/graphql/admin/mutations/resume-group'
import setGroupConcurrency from '@/graphql/admin/mutations/set-group-concurrency'
import getPausedGroups from '@/graphql/admin/queries/get-paused-groups'
import { mainActionQueue } from '@/queues/action'
import type Context from '@/types/express/context'
import { mainActionWorker } from '@/workers/action'

import {
  measurePerPipeConcurrency,
  PER_PIPE_CONCURRENCY_TEST_TIMEOUT_MS,
  pauseActionWorkers,
  resumeActionWorkers,
} from './action-worker-test-helpers'
import { backupWorker, flushQueue, restoreWorker } from './test-helpers'
import type { WorkerState } from './test-helpers'

describe('main action queue', () => {
  let originalWorkerState: WorkerState

  beforeAll(async () => {
    resumeActionWorkers()
    originalWorkerState = await backupWorker(mainActionWorker)
    await mainActionWorker.waitUntilReady()
  })

  afterEach(async () => {
    await flushQueue(mainActionQueue, mainActionWorker)
    await restoreWorker(mainActionWorker, originalWorkerState)
  })

  afterAll(async () => {
    await pauseActionWorkers()
  })

  it(
    "runs at most 3 of one pipe's jobs at once while another pipe's job starts",
    async () => {
      await expect(
        measurePerPipeConcurrency({
          worker: mainActionWorker,
          flowConcurrency: MAIN_ACTION_FLOW_CONCURRENCY,
        }),
      ).resolves.toBe(MAIN_ACTION_FLOW_CONCURRENCY)
    },
    PER_PIPE_CONCURRENCY_TEST_TIMEOUT_MS,
  )

  it(
    "lifts one pipe's cap through the admin setGroupConcurrency mutation",
    async () => {
      const liftedConcurrency = MAIN_ACTION_FLOW_CONCURRENCY + 2

      const setPipeConcurrency = async (
        flowId: string,
        concurrency?: number,
      ) => {
        await setGroupConcurrency(
          {} as AdminMutation,
          {
            input: {
              groupId: flowId,
              appKey: MAIN_QUEUE_ADMIN_APP_KEY,
              concurrency,
            },
          },
          {} as Context,
          {} as GraphQLResolveInfo,
        )
      }

      let liftedFlowId: string | undefined

      try {
        await expect(
          measurePerPipeConcurrency({
            worker: mainActionWorker,
            flowConcurrency: liftedConcurrency,
            beforeEnqueue: async (flowId) => {
              liftedFlowId = flowId
              await setPipeConcurrency(flowId, liftedConcurrency)
            },
          }),
        ).resolves.toBe(liftedConcurrency)
      } finally {
        if (liftedFlowId) {
          await setPipeConcurrency(liftedFlowId)
        }
      }
    },
    PER_PIPE_CONCURRENCY_TEST_TIMEOUT_MS,
  )

  it('pauses, lists and resumes one pipe through the admin API', async () => {
    const flowId = randomUUID()
    const input = { groupId: flowId, appKey: MAIN_QUEUE_ADMIN_APP_KEY }
    const context = {} as Context
    const info = {} as GraphQLResolveInfo

    const listPausedPipes = async () =>
      await getPausedGroups(
        {},
        { appKey: MAIN_QUEUE_ADMIN_APP_KEY },
        context,
        info,
      )

    await pauseGroup({} as AdminMutation, { input }, context, info)
    await expect(listPausedPipes()).resolves.toContain(flowId)

    await resumeGroup({} as AdminMutation, { input }, context, info)
    await expect(listPausedPipes()).resolves.not.toContain(flowId)
  })
})
