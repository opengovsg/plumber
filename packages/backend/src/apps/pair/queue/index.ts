import type { IAppQueue } from '@plumber/types'

import Step from '@/models/step'

// Pair allows 20 calls a minute for each assistant.
const PAIR_ASSISTANT_CALLS_PER_MINUTE = 20

const getGroupConfigForJob: IAppQueue['getGroupConfigForJob'] = async ({
  stepId,
}) => {
  const step = await Step.query().findById(stepId).throwIfNotFound()

  // Process text and Process image have no connection, so they stay ungrouped.
  if (!step.connectionId) {
    return
  }

  return { id: step.connectionId }
}

const queueSettings = {
  getGroupConfigForJob,
  groupLimits: {
    type: 'rate-limit',
    limit: {
      max: PAIR_ASSISTANT_CALLS_PER_MINUTE,
      duration: 60_000,
    },
  },
  isQueueDelayable: false,
  workerType: 'action',
} satisfies IAppQueue

export default queueSettings
