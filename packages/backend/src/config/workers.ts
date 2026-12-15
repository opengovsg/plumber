import { z } from 'zod'

export const CUSTOM_API_WORKER_CONCURRENCY = 5

// Caps one pipe's share of the custom-api worker, so a slow API cannot starve other pipes.
export const CUSTOM_API_FLOW_CONCURRENCY = 3

// Below WORKER_ACTION_CONCURRENCY, so other pipes always keep free main queue slots.
export const MAIN_ACTION_FLOW_CONCURRENCY = 3

export const LETTERSG_WORKER_CONCURRENCY = 5

// Caps one pipe's share of the lettersg worker, so one large pipe cannot starve other pipes.
export const LETTERSG_FLOW_CONCURRENCY = 3

export const WORKER_CONCURRENCY = {
  'custom-api': CUSTOM_API_WORKER_CONCURRENCY,
  lettersg: LETTERSG_WORKER_CONCURRENCY,
  'm365-excel': 3,
  postman: 3,
  'postman-sms': 3,
  slack: 3,
  'telegram-bot': 3,
  tiles: 3,
}

// Maximum number of jobs the m365-excel batch worker collapses into a single
// multi-row Graph insert. Also used as the batch queue's group concurrency cap
// (group.concurrency === batch.size). See make-action-batch-worker.ts.
export const M365_BATCH_SIZE = Number(process.env.M365_BATCH_SIZE ?? '10')

if (!Number.isInteger(M365_BATCH_SIZE) || M365_BATCH_SIZE < 1) {
  throw new Error(
    'M365_BATCH_SIZE environment variable must be a positive integer!',
  )
}

export const DELAY_STEP_GRACE_SECONDS = z.coerce
  .number()
  .int()
  .positive()
  .default(300)
  .parse(process.env.DELAY_STEP_GRACE_SECONDS)
