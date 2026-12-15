import type { IAppQueue } from '@plumber/types'

import { CUSTOM_API_FLOW_CONCURRENCY } from '@/config/workers'

// Each pipe usually calls its own API, so one pipe's rate limit must not hold back other pipes.
const getGroupConfigForJob: IAppQueue['getGroupConfigForJob'] = async ({
  flowId,
}) => ({ id: flowId })

const queueSettings = {
  getGroupConfigForJob,
  groupLimits: {
    type: 'concurrency',
    concurrency: CUSTOM_API_FLOW_CONCURRENCY,
  },
  // A late start behind the pipe's own backlog is congestion, so it stays in the delay SLO.
  groupLimitsCountAsRateLimit: false,
  // IMPORTANT: one user's API must never pause the whole queue.
  isQueueDelayable: false,
  delayGroupOnRateLimit: true,
  workerType: 'action',
} satisfies IAppQueue

export default queueSettings
