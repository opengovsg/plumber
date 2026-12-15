/**
 * Business rules (user decisions), quoted verbatim:
 *
 * - "Overdue pipe: a published scheduled pipe that has a `{flowQ}:flow:repeat`
 *   schedule entry whose run time T is more than G in the past."
 * - "Missing pipe: a published scheduled pipe with no `{flowQ}:flow:repeat`
 *   entry."
 * - "Overdue: T < now − G. G = 15 minutes (user decision), never more than 1
 *   hour. Env var `SCHEDULE_MISSED_RUN_GRACE_SECONDS`, default 900, at most
 *   3600."
 */
import { describe, expect, it } from 'vitest'

import { classifySchedules, parseScheduleEntries } from '../classify-schedules'
import { parseSchedulerPipesCheckConfig } from '../config'

const FLOW_A = '0b9f9a8e-5c1e-4c55-9a39-0f6f3f0a1a11'
const FLOW_B = '1c8e8b7d-4b0d-4b44-8a28-1e5e2e1b2b22'
const FLOW_C = '2d7d7c6c-3a9c-4a33-9b17-2d4d1d2c3c33'

const NOW = Date.UTC(2026, 9, 20, 4, 0, 0)
const GRACE_SECONDS = 900

const scheduleEntries = (runTimes: [string, number][]) =>
  new Map(
    runTimes.map(([flowId, runTimeMillis]) => [
      flowId,
      { member: `flow-${flowId}`, runTimeMillis },
    ]),
  )

const classify = ({
  publishedFlowIds,
  ...input
}: Omit<Parameters<typeof classifySchedules>[0], 'publishedPipes'> & {
  publishedFlowIds: string[]
}) => {
  const { missingPipes, overduePipes } = classifySchedules({
    ...input,
    publishedPipes: publishedFlowIds.map((flowId) => ({
      flowId,
      publishedAt: new Date(NOW).toISOString(),
      triggerKey: 'everyHour',
      triggerParameters: {},
    })),
  })

  return {
    missingFlowIds: missingPipes.map((pipe) => pipe.flowId),
    overdueFlowIds: overduePipes.map(({ pipe }) => pipe.flowId),
  }
}

describe(classifySchedules, () => {
  it('marks a published pipe with no schedule entry as missing', () => {
    const result = classify({
      publishedFlowIds: [FLOW_A],
      scheduleEntryByFlowId: new Map(),
      nowMillis: NOW,
      graceSeconds: GRACE_SECONDS,
    })

    expect(result).toStrictEqual({
      missingFlowIds: [FLOW_A],
      overdueFlowIds: [],
    })
  })

  it('keeps the schedule entry of an overdue pipe', () => {
    const scheduleEntryByFlowId = scheduleEntries([
      [FLOW_A, NOW - GRACE_SECONDS * 1000 - 1],
    ])

    const { overduePipes } = classifySchedules({
      publishedPipes: [
        {
          flowId: FLOW_A,
          publishedAt: new Date(NOW).toISOString(),
          triggerKey: 'everyHour',
          triggerParameters: {},
        },
      ],
      scheduleEntryByFlowId,
      nowMillis: NOW,
      graceSeconds: GRACE_SECONDS,
    })

    expect(overduePipes[0].scheduleEntry).toStrictEqual(
      scheduleEntryByFlowId.get(FLOW_A),
    )
  })

  it('marks a pipe whose run time is more than G in the past as overdue', () => {
    const result = classify({
      publishedFlowIds: [FLOW_A],
      scheduleEntryByFlowId: scheduleEntries([
        [FLOW_A, NOW - GRACE_SECONDS * 1000 - 1],
      ]),
      nowMillis: NOW,
      graceSeconds: GRACE_SECONDS,
    })

    expect(result).toStrictEqual({
      missingFlowIds: [],
      overdueFlowIds: [FLOW_A],
    })
  })

  it('treats a run time exactly G in the past as healthy', () => {
    const result = classify({
      publishedFlowIds: [FLOW_A],
      scheduleEntryByFlowId: scheduleEntries([
        [FLOW_A, NOW - GRACE_SECONDS * 1000],
      ]),
      nowMillis: NOW,
      graceSeconds: GRACE_SECONDS,
    })

    expect(result).toStrictEqual({ missingFlowIds: [], overdueFlowIds: [] })
  })

  it('treats past run times within G and future run times as healthy', () => {
    const result = classify({
      publishedFlowIds: [FLOW_A, FLOW_B],
      scheduleEntryByFlowId: scheduleEntries([
        [FLOW_A, NOW - 60_000],
        [FLOW_B, NOW + 3_600_000],
      ]),
      nowMillis: NOW,
      graceSeconds: GRACE_SECONDS,
    })

    expect(result).toStrictEqual({ missingFlowIds: [], overdueFlowIds: [] })
  })

  it('ignores schedule entries of pipes that are not published', () => {
    const result = classify({
      publishedFlowIds: [FLOW_A],
      scheduleEntryByFlowId: scheduleEntries([
        [FLOW_A, NOW + 60_000],
        [FLOW_B, NOW - 86_400_000],
      ]),
      nowMillis: NOW,
      graceSeconds: GRACE_SECONDS,
    })

    expect(result).toStrictEqual({ missingFlowIds: [], overdueFlowIds: [] })
  })

  it('classifies several pipes at once', () => {
    const result = classify({
      publishedFlowIds: [FLOW_A, FLOW_B, FLOW_C],
      scheduleEntryByFlowId: scheduleEntries([
        [FLOW_B, NOW - 3_600_000],
        [FLOW_C, NOW + 60_000],
      ]),
      nowMillis: NOW,
      graceSeconds: GRACE_SECONDS,
    })

    expect(result).toStrictEqual({
      missingFlowIds: [FLOW_A],
      overdueFlowIds: [FLOW_B],
    })
  })
})

describe(parseScheduleEntries, () => {
  it('reads the flow ID and run time from each entry', () => {
    const entries = parseScheduleEntries([
      `flow-${FLOW_A}`,
      String(NOW),
      `flow-${FLOW_B}`,
      String(NOW + 1000),
    ])

    expect(entries).toStrictEqual(
      new Map([
        [FLOW_A, { member: `flow-${FLOW_A}`, runTimeMillis: NOW }],
        [FLOW_B, { member: `flow-${FLOW_B}`, runTimeMillis: NOW + 1000 }],
      ]),
    )
  })

  it('reads entries written in the older bullmq member format', () => {
    const entries = parseScheduleEntries([
      `flow-${FLOW_A}:${FLOW_A}:::0 * * * *`,
      String(NOW),
    ])

    expect(entries).toStrictEqual(
      new Map([
        [
          FLOW_A,
          {
            member: `flow-${FLOW_A}:${FLOW_A}:::0 * * * *`,
            runTimeMillis: NOW,
          },
        ],
      ]),
    )
  })

  it('skips entries that do not belong to a pipe', () => {
    const entries = parseScheduleEntries(['something-else', String(NOW)])

    expect(entries).toStrictEqual(new Map())
  })
})

describe(parseSchedulerPipesCheckConfig, () => {
  it('defaults G to 15 minutes', () => {
    expect(parseSchedulerPipesCheckConfig({}).missedRunGraceSeconds).toBe(900)
  })

  it('accepts G up to 1 hour', () => {
    expect(
      parseSchedulerPipesCheckConfig({
        SCHEDULE_MISSED_RUN_GRACE_SECONDS: '3600',
      }).missedRunGraceSeconds,
    ).toBe(3600)
  })

  it('rejects G above 1 hour', () => {
    expect(() =>
      parseSchedulerPipesCheckConfig({
        SCHEDULE_MISSED_RUN_GRACE_SECONDS: '3601',
      }),
    ).toThrow()
  })
})
