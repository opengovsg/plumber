export type DatabricksGeneration = 'legacy' | 'new'

type ListedConnection = {
  id?: string | null
  generation?: string | null
}

type StoredConnection<T> = T & { id: string }

// The schema types id as nullable, but every stored connection has one.
const hasId = <T extends ListedConnection>(
  connection: T,
): connection is StoredConnection<T> =>
  typeof connection.id === 'string' && connection.id !== ''

// The API returns null for an invalid stored generation. Such a row must not be auto-bound.
export const databricksGeneration = (
  connection: ListedConnection,
): DatabricksGeneration | null =>
  connection.generation === 'new' || connection.generation === 'legacy'
    ? connection.generation
    : null

export const pickDatabricksConnection = <T extends ListedConnection>(
  connections: readonly T[],
): StoredConnection<T> | undefined => {
  const stored = connections.filter(hasId)

  return (
    stored.find((connection) => databricksGeneration(connection) === 'new') ??
    stored.find((connection) => databricksGeneration(connection) === 'legacy')
  )
}

// A transferred pipe stores the old owner's connection id, which is absent here.
export const databricksReconnectConnections = <T extends ListedConnection>(
  connections: readonly T[],
  storedConnectionId: string,
): T[] => {
  const stored =
    connections.find((connection) => connection.id === storedConnectionId) ??
    pickDatabricksConnection(connections)

  return stored ? [stored] : []
}

// A step on the new connection must not offer the deprecated row again.
// A transferred pipe stores an id that is absent, so that case still returns one row.
export const databricksReconnectDropdownConnections = <
  T extends ListedConnection,
>(
  connections: readonly T[],
  storedConnectionId: string | undefined,
): readonly T[] => {
  if (
    storedConnectionId &&
    !connections.some((connection) => connection.id === storedConnectionId)
  ) {
    return databricksReconnectConnections(connections, storedConnectionId)
  }

  const stored = connections.find(
    (connection) => connection.id === storedConnectionId,
  )

  if (stored?.generation === 'new') {
    return connections.filter((connection) => connection.generation === 'new')
  }

  return connections
}
