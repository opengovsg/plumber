import type { IAppQueue } from '@plumber/types'

import { CUSTOM_API_FLOW_CONCURRENCY } from '@/config/workers'

// Each pipe usually calls its own API, so one pipe's rate limit must not hold back other pipes.
const getGroupConfigForJob: IAppQueue['getGroupConfigForJob'] = async ({
  flowId,
}) => ({ id: flowId })

const queueSettings = {
  getGroupConfigForJob,
  groupLimits: {
    purpose: 'api-limit',
    type: 'concurrency',
    concurrency: CUSTOM_API_FLOW_CONCURRENCY,
  },
  // IMPORTANT: one user's API must never pause the whole queue.
  isQueueDelayable: false,
  workerType: 'action',
} satisfies IAppQueue

export default queueSettings
