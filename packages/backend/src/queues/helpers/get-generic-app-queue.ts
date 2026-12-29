import type { IAppQueue } from '@plumber/types'

import { QUEUE_CONCURRENCY } from '@/config/queues'

/**
 * NOTE: this creates a generic queue for apps that do not require
 * any special queue configuration.
 * It adds a generic group id to the jobs to ensure that the
 * concurrency limit is applied.
 */
export const getGenericAppQueue = (app: keyof typeof QUEUE_CONCURRENCY) => {
  const concurrency = QUEUE_CONCURRENCY[app] || 2

  const getGroupConfigForJob: NonNullable<
    IAppQueue['getGroupConfigForJob']
  > = async () => ({ id: app })

  return {
    getGroupConfigForJob,
    groupLimits: {
      purpose: 'api-limit',
      type: 'concurrency',
      concurrency,
    },
    isQueueDelayable: false,
    workerType: 'action',
  } satisfies IAppQueue
}
