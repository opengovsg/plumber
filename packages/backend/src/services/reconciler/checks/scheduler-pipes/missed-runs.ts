import type { IJSONObject } from '@plumber/types'
import { CronExpressionParser } from 'cron-parser'

import schedulerApp from '@/apps/scheduler'

export const MISSED_RUN_MARKER_TTL_SECONDS = 604_800

// A run time leaves the window before its marker expires, so no task counts it twice.
const LOOK_BACK_CAP_SECONDS = MISSED_RUN_MARKER_TTL_SECONDS

// BullMQ computes run times in the container time zone.
const SCHEDULE_TIME_ZONE = 'Asia/Singapore'

/**
 * Example: an hourly pipe's schedule entry is stuck at 09:00. It is now 12:10 and the grace period is 5 minutes.
 * - 09:00 is `overdue` if its job is still pending. It runs later.
 * - 10:00, 11:00 and 12:00 are `stuck-at-earlier-timestamp`. They never get a job.
 * - A pipe with no schedule entry gets `no-redis-entry` for each run time.
 */
export type MissedRunReason =
  | 'overdue'
  | 'stuck-at-earlier-timestamp'
  | 'no-redis-entry'

export interface MissedRun {
  flowId: string
  runTimeMillis: number
  reason: MissedRunReason
}

export const getSchedulePattern = (
  triggerKey: string,
  triggerParameters: IJSONObject,
): string => {
  const trigger = schedulerApp.triggers?.find(
    (candidate) => candidate.key === triggerKey,
  )

  const pattern = trigger?.getInterval?.(triggerParameters)

  if (!pattern) {
    throw new Error(`Trigger ${triggerKey} has no schedule`)
  }

  return pattern
}

interface DueWindow {
  nowMillis: number
  graceSeconds: number
}

export const getLookBackStartMillis = (nowMillis: number): number =>
  nowMillis - LOOK_BACK_CAP_SECONDS * 1000

const getDueRange = ({ nowMillis, graceSeconds }: DueWindow) => ({
  earliestMillis: getLookBackStartMillis(nowMillis),
  latestMillis: nowMillis - graceSeconds * 1000,
})

const isDue = (runTimeMillis: number, window: DueWindow): boolean => {
  const { earliestMillis, latestMillis } = getDueRange(window)

  return runTimeMillis >= earliestMillis && runTimeMillis <= latestMillis
}

const listDueRunTimesAfter = (
  pattern: string,
  afterMillis: number,
  window: DueWindow,
): number[] => {
  const { earliestMillis, latestMillis } = getDueRange(window)

  if (latestMillis < earliestMillis) {
    return []
  }

  // cron-parser works in whole seconds, so start a second early to keep an exact match.
  const interval = CronExpressionParser.parse(pattern, {
    currentDate: new Date(Math.max(afterMillis, earliestMillis - 1000)),
    tz: SCHEDULE_TIME_ZONE,
  })

  const runTimes: number[] = []

  for (
    let runTimeMillis = interval.next().getTime();
    runTimeMillis <= latestMillis;
    runTimeMillis = interval.next().getTime()
  ) {
    if (runTimeMillis > afterMillis && runTimeMillis >= earliestMillis) {
      runTimes.push(runTimeMillis)
    }
  }

  return runTimes
}

interface FindOverduePipeMissedRunsInput extends DueWindow {
  flowId: string
  pattern: string
  nextRunTimeMillis: number
  isNextRunJobPending: boolean
}

export const findOverduePipeMissedRuns = ({
  flowId,
  pattern,
  nextRunTimeMillis,
  isNextRunJobPending,
  ...window
}: FindOverduePipeMissedRunsInput): MissedRun[] => {
  const missedRuns: MissedRun[] = []

  if (isNextRunJobPending && isDue(nextRunTimeMillis, window)) {
    missedRuns.push({
      flowId,
      runTimeMillis: nextRunTimeMillis,
      reason: 'overdue',
    })
  }

  for (const runTimeMillis of listDueRunTimesAfter(
    pattern,
    nextRunTimeMillis,
    window,
  )) {
    missedRuns.push({
      flowId,
      runTimeMillis,
      reason: 'stuck-at-earlier-timestamp',
    })
  }

  return missedRuns
}

interface FindMissingPipeMissedRunsInput extends DueWindow {
  flowId: string
  pattern: string
  publishedAtMillis: number
  latestExecutionMillis: number | undefined
}

export const findMissingPipeMissedRuns = ({
  flowId,
  pattern,
  publishedAtMillis,
  latestExecutionMillis,
  ...window
}: FindMissingPipeMissedRunsInput): MissedRun[] => {
  // A pipe that lost its entry today must not count older run times that already ran.
  const startMillis = Math.max(publishedAtMillis, latestExecutionMillis ?? 0)

  return listDueRunTimesAfter(pattern, startMillis, window).map(
    (runTimeMillis) => ({ flowId, runTimeMillis, reason: 'no-redis-entry' }),
  )
}
