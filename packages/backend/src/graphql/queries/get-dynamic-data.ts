import apps from '@/apps'
import { BadUserInputError } from '@/errors/graphql-errors'
import { findDynamicDataQuery } from '@/helpers/find-dynamic-data-query'
import { APP_CONNECTION_FIELDS } from '@/helpers/get-shared-connection-details'
import { isConnectionFieldSharedWithFlow } from '@/helpers/shared-connection-field'
import { loadAccessibleSteps } from '@/services/access'
import {
  runStepDynamicData,
  shouldRunDynamicDataAsOwner,
} from '@/services/dynamic-data'

import type { QueryResolvers } from '../__generated__/types.generated'

const getDynamicData: NonNullable<QueryResolvers['getDynamicData']> = async (
  _parent,
  params,
  context,
) => {
  const { stepId, key: dynamicDataKey, parameters } = params

  const [step] = await loadAccessibleSteps({
    user: context.currentUser,
    stepIds: [stepId],
    role: 'viewer',
    graph: {
      connection: true,
      flow: {
        user: true,
      },
    },
  })

  if (!step || !step.appKey) {
    return null
  }

  const { appKey } = step
  const app = apps[appKey]
  const { connection } = step

  if (app.auth && !connection) {
    return null
  }

  const command = findDynamicDataQuery(app, dynamicDataKey)

  if (!command) {
    throw new BadUserInputError(`Dynamic data ${dynamicDataKey} not found`)
  }

  // The listing key is filtered inside runStepDynamicData. Other keys must
  // already point at a file the owner shared with this pipe.
  if (
    step.flow.role !== 'owner' &&
    APP_CONNECTION_FIELDS[appKey]?.dynamicDataKey !== dynamicDataKey &&
    !(await isConnectionFieldSharedWithFlow({
      flowId: step.flowId,
      appKey,
      connectionId: step.connectionId,
      parameters: {
        ...step.parameters,
        ...parameters,
      },
    }))
  ) {
    throw new BadUserInputError('Selected file is not shared with this pipe')
  }

  const result = await runStepDynamicData({
    user: context.currentUser,
    step,
    command,
    parameters,
    runAsOwner: shouldRunDynamicDataAsOwner(step),
  })

  if (result.ok === false) {
    throw new Error(JSON.stringify(result.error))
  }

  return result.data
}

export default getDynamicData
