import type { AdminMutationResolvers } from '../../__generated__/types.generated'
import { getAdminActionQueue } from '../helpers/get-admin-action-queue'

const setGroupConcurrency: NonNullable<
  AdminMutationResolvers['setGroupConcurrency']
> = async (_parent, params, _context) => {
  const {
    input: { groupId, appKey, concurrency },
  } = params

  const queue = getAdminActionQueue(appKey)

  if (concurrency == undefined) {
    // unsets group concurrency
    await queue.deleteGroupConcurrency(groupId)
  } else if (typeof concurrency === 'number' && concurrency > 0) {
    // set group concurrency
    // actually sets this in the db, e.g.:
    // key: "bull:{app-actions-tiles}:groups:concurrency"
    // value: "{"<TILE_ID>-findSingleRow":"<CONCURRENCY>"}"
    await queue.setGroupConcurrency(groupId, concurrency)
  }

  const result = await queue.getGroupConcurrency(groupId)

  return result
}

export default setGroupConcurrency
