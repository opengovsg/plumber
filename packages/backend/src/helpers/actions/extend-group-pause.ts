import { redisAppDataClient } from '@/helpers/redis-app-data'

// Keeps a pause's deadline after it ends, so a late job can still tell a 429 held it back.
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
local deadline = math.max(now + tonumber(ARGV[1]), tonumber(redis.call('GET', KEYS[1]) or 0))
local remaining = deadline - now
redis.call('SET', KEYS[1], deadline, 'PX', remaining + tonumber(ARGV[2]))
return remaining
`

/**
 * Returns how long the group should stay paused, never less than `delayInMs`.
 *
 * IMPORTANT: BullMQ Pro replaces a group's pause, so concurrent jobs of one
 * group must all pass it the same longest duration.
 */
export const extendGroupPause = async ({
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

/** Whether a 429 kept the group paused at or after `timestampMs`. */
export const wasGroupPausedAfter = async ({
  queueName,
  groupId,
  timestampMs,
}: {
  queueName: string
  groupId: string
  timestampMs: number
}): Promise<boolean> => {
  const deadline = await redisAppDataClient.get(
    makeGroupPauseKey(queueName, groupId),
  )

  return deadline !== null && Number(deadline) >= timestampMs
}
