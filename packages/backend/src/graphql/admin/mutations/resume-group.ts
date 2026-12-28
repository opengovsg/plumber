import type { AdminMutationResolvers } from '../../__generated__/types.generated'
import { getAdminActionQueue } from '../helpers/get-admin-action-queue'

const resumeGroup: NonNullable<AdminMutationResolvers['resumeGroup']> = async (
  _parent,
  params,
  _context,
) => {
  const {
    input: { groupId, appKey },
  } = params

  const queue = getAdminActionQueue(appKey)

  return await queue.resumeGroup(groupId)
}

export default resumeGroup
