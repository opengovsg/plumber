import type { AdminMutationResolvers } from '../../__generated__/types.generated'
import { getAdminActionQueue } from '../helpers/get-admin-action-queue'

const pauseGroup: NonNullable<AdminMutationResolvers['pauseGroup']> = async (
  _parent,
  params,
  _context,
) => {
  const {
    input: { groupId, queue: queueInput },
  } = params

  const queue = getAdminActionQueue(queueInput)

  return await queue.pauseGroup(groupId)
}

export default pauseGroup
