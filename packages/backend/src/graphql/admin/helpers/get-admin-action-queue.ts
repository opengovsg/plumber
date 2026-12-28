import { BadUserInputError } from '@/errors/graphql-errors'
import { actionQueuesByName, mainActionQueue } from '@/queues/action'

// IMPORTANT: the main queue runs every app without its own queue, so an admin must name it explicitly.
export const MAIN_QUEUE_ADMIN_APP_KEY = 'main'

export const getAdminActionQueue = (appKey: string) => {
  if (appKey === MAIN_QUEUE_ADMIN_APP_KEY) {
    return mainActionQueue
  }

  const queueName = `{app-actions-${appKey}}`
  const queue = actionQueuesByName[queueName]

  if (!queue) {
    throw new BadUserInputError(`Queue ${queueName} not found`)
  }

  return queue
}
