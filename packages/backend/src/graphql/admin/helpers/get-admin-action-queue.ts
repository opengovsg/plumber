import { BadUserInputError } from '@/errors/graphql-errors'
import type {
  AdminQueueInput,
  CoreQueueWithGroups,
} from '@/graphql/__generated__/types.generated'
import { actionQueuesByName, mainActionQueue } from '@/queues/action'

const CORE_QUEUES_WITH_GROUPS = {
  MAIN_ACTION: mainActionQueue,
} satisfies Record<CoreQueueWithGroups, typeof mainActionQueue>

export const getAdminActionQueue = (queue: AdminQueueInput) => {
  if (queue.core != null) {
    return CORE_QUEUES_WITH_GROUPS[queue.core]
  }

  const queueName = `{app-actions-${queue.appKey}}`
  const appQueue = actionQueuesByName[queueName]

  if (!appQueue) {
    throw new BadUserInputError(`Queue ${queueName} not found`)
  }

  return appQueue
}
