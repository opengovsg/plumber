import type { IApp } from '@/../../types'
import { ForbiddenError } from '@/errors/graphql-errors'
import App from '@/models/app'
import Flow from '@/models/flow'
import FlowConnections from '@/models/flow-connections'
import TableMetadata from '@/models/table-metadata'

import type { QueryResolvers } from '../__generated__/types.generated'

const findApp = (appKey: string, apps: IApp[]): IApp => {
  const app = apps.find((a: IApp) => a.key === appKey)

  if (!app) {
    throw new Error(`App not found for key: ${appKey}`)
  }

  return app
}

const getFlowConnections: NonNullable<
  QueryResolvers['getFlowConnections']
> = async (_parent, params, context) => {
  const apps = await App.findAll()

  const flow = await context.currentUser
    .withAccessibleFlows({ requiredRole: 'editor' })
    .findById(params.flowId)

  if (!flow) {
    throw new ForbiddenError(
      'You do not have sufficient permissions for this pipe',
    )
  }

  const rawFlowConnections = await FlowConnections.query()
    .where({
      flow_id: params.flowId,
    })
    .withGraphFetched({
      connection: true,
      user: true,
      table: true,
    })
    .modifyGraph('connection', (builder) => {
      builder.where('draft', false)
    })

  /**
   * we check if there are any flow connections for the flow first
   * there is a possibility that an Editor could have been added to the flow,
   * added their connection, but was removed from the flow after.
   *
   * if there are none, then we fetch the connections from the steps
   */
  if (rawFlowConnections.length === 0) {
    const flowWithSteps = await Flow.query()
      .findById(params.flowId)
      .withGraphFetched({ steps: { connection: true } })

    const steps = flowWithSteps?.steps ?? []

    // Regular app connections: deduplicate by connectionId
    const seenConnectionIds = new Set<string>()

    const connectionResults = steps.flatMap((step) => {
      const { connectionId, connection } = step

      if (!connectionId || !connection || seenConnectionIds.has(connectionId)) {
        return []
      }

      seenConnectionIds.add(connectionId)
      const app = findApp(connection.key, apps)

      return [
        {
          flowId: params.flowId,
          connectionId,
          connectionType: 'connection',
          addedBy: context.currentUser.email,
          appName: app.name,
          appIconUrl: app.iconUrl,
          connectionName:
            (connection.formattedData?.screenName as string) ?? '',
          isDeletable: false,
        },
      ]
    })

    // Tiles table connections: identified by appKey === 'tiles' + parameters.tableId
    const seenTableIds = new Set<string>()

    const tableSteps = steps.filter((step) => {
      const tableId = step.parameters?.tableId as string | undefined

      if (step.appKey !== 'tiles' || !tableId) {
        return false
      }

      if (seenTableIds.has(tableId)) {
        return false
      }

      seenTableIds.add(tableId)

      return true
    })

    const tilesApp = findApp('tiles', apps)
    const tableIds = tableSteps.map((step) => step.parameters.tableId as string)
    const tables = await TableMetadata.query().findByIds(tableIds)
    const tableMap = new Map(tables.map((t) => [t.id, t]))

    const tableResults = tableSteps.map((step) => {
      const tableId = step.parameters.tableId as string

      return {
        flowId: params.flowId,
        connectionId: tableId,
        connectionType: 'table',
        addedBy: context.currentUser.email,
        appName: tilesApp.name,
        appIconUrl: tilesApp.iconUrl,
        connectionName: tableMap.get(tableId)?.name ?? '',
        isDeletable: false,
      }
    })

    return [...connectionResults, ...tableResults]
  }

  return rawFlowConnections.flatMap((flowConnection) => {
    const { table, connection } = flowConnection

    // Skips flow connections whose table or connection no longer exists.
    const source =
      flowConnection.connectionType === 'table'
        ? table && { appKey: 'tiles', connectionName: table.name ?? '' }
        : connection && {
            appKey: connection.key,
            connectionName:
              (connection.formattedData?.screenName as string) ?? '',
          }

    if (!source) {
      return []
    }

    const app = findApp(source.appKey, apps)

    return [
      {
        flowId: flowConnection.flowId,
        connectionId: flowConnection.connectionId,
        connectionType: flowConnection.connectionType,
        addedBy: flowConnection?.user?.email || '',
        appName: app.name,
        appIconUrl: app.iconUrl,
        connectionName: source.connectionName,
        isDeletable: true,
      },
    ]
  })
}

export default getFlowConnections
