import type User from '@/models/user'
import {
  connectionLabel,
  type McpConnection,
} from '@/services/mcp/list-connections'

import { readDatabricksGeneration } from '../common/connection-generation'
import { ensureDatabricksConnection } from './ensure-new-connection'
import { loadDatabricksConnections } from './get-system-added-connections'

export const listDatabricksConnectionsForNewStep = async (
  user: User,
): Promise<McpConnection[]> => {
  const gateOn = await ensureDatabricksConnection(user, true)
  const connections = await loadDatabricksConnections(user)

  // The picker auto-assigns a single option, so a gated list must contain only the new row.
  const visible = gateOn
    ? connections.filter(
        (connection) =>
          readDatabricksGeneration(connection.formattedData?.generation) ===
          'new',
      )
    : connections

  return visible.map((connection) => ({
    id: connection.id,
    appKey: connection.key,
    verified: connection.verified,
    label: connectionLabel(connection),
  }))
}
