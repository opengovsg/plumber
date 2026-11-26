import { DynamoDBTableOperations } from './dynamodb/class'
import { PostgresTableOperations } from './pg/class'
import type { DatabaseType, TableOperations } from './types'

export const getTableOperations = (
  databaseType: DatabaseType,
): TableOperations => {
  if (databaseType === 'pg') {
    return new PostgresTableOperations()
  }

  return new DynamoDBTableOperations()
}
