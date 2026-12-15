import type {
  DynamicDataOutput,
  IDynamicData,
  IGlobalVariable,
} from '@plumber/types'

import logger from '@/helpers/logger'
import User from '@/models/user'

const dynamicData: IDynamicData = {
  name: 'List Tables',
  key: 'listTables',

  async run($: IGlobalVariable): Promise<DynamicDataOutput> {
    if (!$.user?.id) {
      throw new Error('No user found')
    }

    try {
      const currentUser = await User.query()
        .findById($.user.id)
        .throwIfNotFound()

      const tiles = await currentUser
        .$relatedQuery('tables')
        .whereIn('role', ['owner', 'editor'])
        .orderBy('created_at', 'desc')

      return {
        data: tiles.map((tile) => ({
          value: tile.id,
          name: tile.name,
        })),
      }
    } catch (error) {
      logger.error(error)
      throw new Error('Unable to fetch list of tiles', { cause: error })
    }
  },
}

export default dynamicData
