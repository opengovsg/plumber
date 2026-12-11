import type { ISystemAddedConnectionAuth } from '@plumber/types'

import addHasPublishedFlows from '@/helpers/add-has-published-flows'
import User from '@/models/user'

import { APP_KEY } from '../common/constants'
import { ensureDatabricksConnection } from './ensure-new-connection'

export const loadDatabricksConnections = async (user: User) =>
  addHasPublishedFlows(
    user
      .$relatedQuery('connections')
      .select('connections.*')
      .fullOuterJoinRelated('steps')
      .where({
        'connections.key': APP_KEY,
      })
      .countDistinct('steps.flow_id as flowCount')
      .groupBy('connections.id')
      .orderBy('created_at', 'desc'),
  )

const getSystemAddedConnections: NonNullable<
  ISystemAddedConnectionAuth['getSystemAddedConnections']
> = async function getSystemAddedConnections(user) {
  if (!(user instanceof User)) {
    throw new TypeError(
      'Invalid user object received by Databricks getSystemAddedConnections',
    )
  }

  await ensureDatabricksConnection(user, false)

  return loadDatabricksConnections(user)
}

export default getSystemAddedConnections
