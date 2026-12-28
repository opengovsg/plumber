import type { IAppQueue } from '@plumber/types'

import { LETTERSG_FLOW_CONCURRENCY } from '@/config/workers'

// A pipe that issues many letters at once must not hold back other pipes.
const getGroupConfigForJob: IAppQueue['getGroupConfigForJob'] = async ({
  flowId,
}) => ({ id: flowId })

const queueSettings = {
  getGroupConfigForJob,
  groupLimits: {
    type: 'concurrency',
    concurrency: LETTERSG_FLOW_CONCURRENCY,
  },
  groupLimitPurpose: 'fairness',
  // IMPORTANT: one pipe's LetterSG errors must never pause the whole queue.
  isQueueDelayable: false,
  workerType: 'action',
} satisfies IAppQueue

export default queueSettings
