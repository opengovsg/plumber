import { GroupStatus } from '@taskforcesh/bullmq-pro'

import type { AdminQueryResolvers } from '../../__generated__/types.generated'
import { getAdminActionQueue } from '../helpers/get-admin-action-queue'

const getPausedGroups: NonNullable<
  AdminQueryResolvers['getPausedGroups']
> = async (_parent, params, _context) => {
  const { queue: queueInput } = params
  const queue = getAdminActionQueue(queueInput)

  const pausedGroups = await queue.getGroupsByStatus(GroupStatus.Paused)

  return pausedGroups.map((group) => group.id)
}

export default getPausedGroups
