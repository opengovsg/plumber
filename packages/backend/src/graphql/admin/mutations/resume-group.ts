import type { AdminMutationResolvers } from '../../__generated__/types.generated'
import { getAdminActionQueue } from '../helpers/get-admin-action-queue'

const resumeGroup: NonNullable<AdminMutationResolvers['resumeGroup']> = async (
  _parent,
  params,
  _context,
) => {
  const {
    input: { groupId, queue: queueInput },
  } = params

  const queue = getAdminActionQueue(queueInput)

  return await queue.resumeGroup(groupId)
}

export default resumeGroup
