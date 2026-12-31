/**
 * Business-critical rules for Scheduler:
 * 3. "Publishing stores the repeatable job under the key `flow-<flowId>`.
 *    Unpublishing removes the schedule entry, the `repeat:<key>` hash and the
 *    delayed next-run job. This holds for both the `flow-<flowId>` key and the
 *    legacy `flow-<id>:<id>:::<cron>` key written by bullmq 5.7.8."
 *
 * The developer specified these rules. A failing test here means the
 * implementation regressed. Confirm with the user before loosening or
 * deleting an assertion.
 *
 * Rules 1 and 2 and rule 3's delayed job ids live in `business-rules.critical.test.ts`.
 */
import { createHash, randomUUID } from 'node:crypto'

import { beforeEach, describe, expect, it } from 'vitest'

import cronTimes from '@/apps/scheduler/common/cron-times'
import { generateMockContext } from '@/graphql/__tests__/mutations/tiles/table.mock'
import updateFlowStatus from '@/graphql/mutations/update-flow-status'
import {
  REMOVE_AFTER_7_DAYS_OR_50_JOBS,
  REMOVE_AFTER_30_DAYS,
} from '@/helpers/default-job-configuration'
import Flow from '@/models/flow'
import Step from '@/models/step'
import type User from '@/models/user'
import flowQueue from '@/queues/flow'
import type Context from '@/types/express/context'

const HOUR_MILLIS = 3_600_000

const md5 = (value: string) => createHash('md5').update(value).digest('hex')

// Rule 3
describe('scheduler publish and unpublish', () => {
  let context: Context
  let owner: User
  let flowId: string

  const seedFlow = async () => {
    await Step.query().insert([
      {
        flowId,
        appKey: 'scheduler',
        key: 'everyHour',
        type: 'trigger',
        position: 1,
        status: 'completed',
        parameters: {},
        config: {},
      },
      {
        flowId,
        appKey: 'custom-api',
        key: 'httpRequest',
        type: 'action',
        position: 2,
        status: 'completed',
        parameters: {},
        config: {},
      },
    ])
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

  const setStatus = async (active: boolean) => {
    const flow = await loadFlow()

    return updateFlowStatus(
      {},
      {
        input: {
          id: flowId,
          active,
          updatedAt: String(new Date(flow.updatedAt).getTime()),
        },
      },
      { ...context, currentUser: owner },
    )
  }

  const flowRepeatableJob = async () => {
    const jobs = await flowQueue.getRepeatableJobs()

    return jobs.find((job) => job.key.startsWith(`flow-${flowId}`))
  }

  const readScheduleKeys = async (member: string, delayedJobId: string) => {
    const client = await flowQueue.client

    return {
      scheduleEntry: await client.zscore(flowQueue.keys.repeat, member),
      repeatHash: await client.exists(flowQueue.toKey(`repeat:${member}`)),
      delayedJob: (await flowQueue.getJob(delayedJobId)) ?? null,
      delayedEntry: await client.zscore(flowQueue.keys.delayed, delayedJobId),
    }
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

  it('publishes under the exact key flow-<flowId> with a delayed next run', async () => {
    await seedFlow()

    await setStatus(true)

    const [repeatable] = await flowQueue.getRepeatableJobs()
    const delayed = await flowQueue.getDelayed()

    expect(repeatable.key).toStrictEqual(`flow-${flowId}`)
    expect(delayed.map((job) => job.id)).toStrictEqual([
      `repeat:flow-${flowId}:${repeatable.next}`,
    ])
  })

  it('removes every schedule key on unpublish for the flow-<flowId> key', async () => {
    await seedFlow()
    await setStatus(true)

    const member = `flow-${flowId}`
    const [repeatable] = await flowQueue.getRepeatableJobs()
    const delayedJobId = `repeat:${member}:${repeatable.next}`
    const client = await flowQueue.client
    // bullmq 5.70.2 writes this hash only for some members, so seed it to pin its removal.
    await client.hset(flowQueue.toKey(`repeat:${member}`), {
      name: member,
      pattern: cronTimes.everyHourExcludingWeekends,
    })

    expect(await readScheduleKeys(member, delayedJobId)).toStrictEqual({
      scheduleEntry: String(repeatable.next),
      repeatHash: 1,
      delayedJob: expect.anything(),
      delayedEntry: expect.any(String),
    })

    await setStatus(false)

    expect(await readScheduleKeys(member, delayedJobId)).toStrictEqual({
      scheduleEntry: null,
      repeatHash: 0,
      delayedJob: null,
      delayedEntry: null,
    })
  })

  // After an upgrade, 5.70.2 enqueues the next run of a 5.7.8 entry under its own id recipe.
  it.each([
    {
      writer: 'bullmq 5.7.8',
      checksum: (name: string, member: string) =>
        md5(`${name}${flowId}${md5(member)}`),
    },
    {
      writer: 'bullmq 5.70.2',
      checksum: (name: string, member: string) => md5(`${name}${md5(member)}`),
    },
  ])(
    'removes every schedule key on unpublish for a legacy key with a next run from $writer',
    async ({ checksum }) => {
      await seedFlow()
      await markActive()

      const name = `flow-${flowId}`
      const member = `${name}:${flowId}:::${cronTimes.everyHourExcludingWeekends}`

      // At least an hour ahead, so the job is still delayed when it is added.
      const next =
        Math.ceil(Date.now() / HOUR_MILLIS) * HOUR_MILLIS + HOUR_MILLIS

      const delayedJobId = `repeat:${checksum(name, member)}:${next}`
      const client = await flowQueue.client
      await client.zadd(flowQueue.keys.repeat, next, member)
      await client.hset(flowQueue.toKey(`repeat:${member}`), {
        name,
        pattern: cronTimes.everyHourExcludingWeekends,
      })
      await flowQueue.add(
        name,
        { flowId },
        { jobId: delayedJobId, delay: next - Date.now() },
      )

      expect(await readScheduleKeys(member, delayedJobId)).toStrictEqual({
        scheduleEntry: String(next),
        repeatHash: 1,
        delayedJob: expect.anything(),
        delayedEntry: expect.any(String),
      })

      await setStatus(false)

      expect(await readScheduleKeys(member, delayedJobId)).toStrictEqual({
        scheduleEntry: null,
        repeatHash: 0,
        delayedJob: null,
        delayedEntry: null,
      })
    },
  )
})
