import { redisAppDataClient } from '@/helpers/redis-app-data'

// Keeps pauses after they end, so a late job can still tell a 429 held it back.
const GROUP_PAUSE_HISTORY_MS = 24 * 60 * 60 * 1000

const makeGroupPauseKey = (queueName: string, groupId: string): string =>
  `group-pause:${queueName}:${groupId}`

/**
 * Redis TIME gives every worker one clock. The pause only ever grows, so a
 * shorter Retry-After cannot cut short a longer one already in force.
 */
const EXTEND_DEADLINE_SCRIPT = `
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local deadline = tonumber(redis.call('HGET', KEYS[1], 'deadline') or 0)
if deadline < now then
  if deadline > 0 then
    redis.call('HSET', KEYS[1], 'previousStart', redis.call('HGET', KEYS[1], 'start'), 'previousDeadline', deadline)
  end
  redis.call('HSET', KEYS[1], 'start', now)
end
deadline = math.max(now + tonumber(ARGV[1]), deadline)
local remaining = deadline - now
redis.call('HSET', KEYS[1], 'deadline', deadline)
redis.call('PEXPIRE', KEYS[1], remaining + tonumber(ARGV[2]))
return remaining
`

const extendGroupPause = async ({
  queueName,
  groupId,
  delayInMs,
}: {
  queueName: string
  groupId: string
  delayInMs: number
}): Promise<number> => {
  // Redis `SET PX` rejects fractions and BullMQ rejects a 0 ms pause.
  const wholeDelayInMs = Math.max(Math.ceil(delayInMs), 1)

  const remainingMs = await redisAppDataClient.eval(
    EXTEND_DEADLINE_SCRIPT,
    1,
    makeGroupPauseKey(queueName, groupId),
    wholeDelayInMs,
    GROUP_PAUSE_HISTORY_MS,
  )

  return Number(remainingMs)
}

const REMAINING_PAUSE_SCRIPT = `
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
return tonumber(redis.call('HGET', KEYS[1], 'deadline') or 0) - now
`

// Each re-apply means another job extended the pause meanwhile, so a few rounds always settle.
const MAX_PAUSE_APPLY_ROUNDS = 5

const applyLatestPause = async ({
  pauseKey,
  pauseMs,
  applyPause,
  round,
}: {
  pauseKey: string
  pauseMs: number
  applyPause: (pauseMs: number) => Promise<void>
  round: number
}): Promise<void> => {
  await applyPause(pauseMs)

  const remainingMs = Number(
    await redisAppDataClient.eval(REMAINING_PAUSE_SCRIPT, 1, pauseKey),
  )

  if (remainingMs > pauseMs && round < MAX_PAUSE_APPLY_ROUNDS) {
    await applyLatestPause({
      pauseKey,
      pauseMs: remainingMs,
      applyPause,
      round: round + 1,
    })
  }
}

/**
 * IMPORTANT: BullMQ Pro's `rateLimitGroup` replaces a group's pause. A job can
 * apply a shorter pause after another job applied a longer one, so each job
 * re-reads the deadline after applying and applies it again if it grew.
 */
export const pauseGroup = async ({
  queueName,
  groupId,
  delayInMs,
  applyPause,
}: {
  queueName: string
  groupId: string
  delayInMs: number
  applyPause: (pauseMs: number) => Promise<void>
}): Promise<void> => {
  await applyLatestPause({
    pauseKey: makeGroupPauseKey(queueName, groupId),
    pauseMs: await extendGroupPause({ queueName, groupId, delayInMs }),
    applyPause,
    round: 1,
  })
}

// Another job's 429 can start a new pause between this job's start and this read, so the previous pause is checked too.
export const wasGroupPausedWhileWaiting = async ({
  queueName,
  groupId,
  dueAt,
  startedAt,
}: {
  queueName: string
  groupId: string
  dueAt: number
  startedAt: number
}): Promise<boolean> => {
  const [start, deadline, previousStart, previousDeadline] =
    await redisAppDataClient.hmget(
      makeGroupPauseKey(queueName, groupId),
      'start',
      'deadline',
      'previousStart',
      'previousDeadline',
    )

  const overlapsWait = (
    pauseStart: string | null,
    pauseDeadline: string | null,
  ): boolean =>
    pauseStart !== null &&
    pauseDeadline !== null &&
    Number(pauseStart) <= startedAt &&
    Number(pauseDeadline) >= dueAt

  return (
    overlapsWait(start, deadline) ||
    overlapsWait(previousStart, previousDeadline)
  )
}
