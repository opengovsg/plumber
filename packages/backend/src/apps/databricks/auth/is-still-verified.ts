import type { IGlobalVariable } from '@plumber/types'

import Connection from '@/models/connection'

import { resolveSchemaName } from '../common/construct-schema-name'
import { checkSchemaExists } from './check-schema-exists'

const isStillVerified = async ($: IGlobalVariable) => {
  if (!$.auth.connectionId) {
    return false
  }

  const databricksConnection = await Connection.query().findById(
    $.auth.connectionId,
  )

  if (!databricksConnection) {
    return false
  }

  // Once a schema has been seen, we skip re-checking Databricks on every test
  // to avoid opening a SQL session per call. The cached result only holds for
  // the schema it was checked against.
  if (
    databricksConnection.verified &&
    (await resolveSchemaName($)) ===
      databricksConnection.formattedData?.screenName
  ) {
    return true
  }

  return checkSchemaExists($)
}

export default isStillVerified
