import type {
  DynamicDataOutput,
  IDynamicData,
  IGlobalVariable,
} from '@plumber/types'

import logger from '@/helpers/logger'
import User from '@/models/user'

const dynamicData: IDynamicData = {
  name: 'List Columns',
  key: 'listColumns',

  async run($: IGlobalVariable): Promise<DynamicDataOutput> {
    if (!$.user?.id) {
      throw new Error('No user found')
    }

    if (!$.step.parameters.tableId) {
      return { data: [] }
    }

    try {
      const currentUser = await User.query()
        .findById($.user.id)
        .throwIfNotFound()

      const tile = await currentUser
        .$relatedQuery('tables')
        .findById($.step.parameters.tableId as string)
        .whereIn('role', ['owner', 'editor'])
        .throwIfNotFound({
          message: 'Tile may have been deleted. Please check your tile.',
        })

      const columns = await tile
        .$relatedQuery('columns')
        .orderBy('position', 'asc')

      return {
        data: columns.map(({ id, name }) => ({
          value: id,
          // + 1 since zero-indexed
          name,
        })),
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : undefined
      logger.error(errorMessage ?? 'Tiles dynamic data: list columns error', {
        userId: $.user?.id,
        tableId: $.step.parameters.tableId,
        flowId: $.flow?.id,
        stepId: $.step?.id,
      })
      throw new Error(errorMessage ?? 'Unable to fetch columns', {
        cause: error,
      })
    }
  },
}

export default dynamicData
