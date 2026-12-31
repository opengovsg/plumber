import type { IRawAction } from '@plumber/types'

import { logSendModeChange } from '@/apps/postman/common/log-send-mode-change'
import { getEndStepConfigForUpdateStep } from '@/apps/toolbox/actions/if-then/infra/handle-update-step'
import { BadUserInputError } from '@/errors/graphql-errors'
import {
  addFlowConnection,
  addFlowTableConnection,
} from '@/helpers/add-flow-connection'
import logger from '@/helpers/logger'
import { isConnectionFieldSharedWithFlow } from '@/helpers/shared-connection-field'
import Step from '@/models/step'
import { loadAccessibleStep } from '@/services/access'
import { getConnection } from '@/services/connection'
import { lockStepAndPipe } from '@/services/pipe-lock'
import { lookupStepDefinition } from '@/services/step-definition'
import { prepareStepParameters } from '@/services/step-parameters'

import type { MutationResolvers } from '../__generated__/types.generated'

const updateStep: NonNullable<MutationResolvers['updateStep']> = async (
  _parent,
  params,
  context,
) => {
  const { input } = params

  if (!input) {
    throw new BadUserInputError('Missing input')
  }

  const {
    id,
    appKey,
    key,
    connection: inputConnection,
    flow: inputFlow,
    parameters: inputParameters,
  } = input

  if (!id) {
    throw new BadUserInputError('Missing id')
  }

  if (!appKey || !key) {
    throw new BadUserInputError('Missing appKey or key')
  }

  if (!inputConnection) {
    throw new BadUserInputError('Missing connection')
  }

  if (!inputFlow?.id || !inputFlow.updatedAt) {
    throw new BadUserInputError('Missing flow')
  }

  if (!inputParameters) {
    throw new BadUserInputError('Missing parameters')
  }

  const flowId = inputFlow.id
  const flowUpdatedAt = inputFlow.updatedAt

  let previousStep: Step | undefined

  const step = await Step.transaction(async (trx) => {
    const step = await loadAccessibleStep({
      user: context.currentUser,
      stepId: id,
      flowId,
      role: 'editor',
      trx,
    })

    if (!step) {
      throw new BadUserInputError('Step not found')
    }

    previousStep = step

    const lookup = lookupStepDefinition(appKey, key, step.type)

    if (lookup.kind === 'unknown') {
      logger.error({
        event: 'updateStep: no such trigger or action',
        appKey,
        key,
      })
      throw new BadUserInputError('No such trigger or action')
    }

    // The read above can predate an AI builder edit that is still committing.
    const { pipe } = await lockStepAndPipe({ stepId: id, pipeId: flowId, trx })
    pipe.assertNotUpdatedSince(flowUpdatedAt, context.currentUser.id)

    if (inputConnection.id) {
      // if connectionId is specified, verify that the connection exists
      // this prevents editors from adding their own connections, only flow connections can be added
      const connection = await getConnection({
        user: context.currentUser,
        connectionId: inputConnection.id,
        flowId,
        includeOwnConnections: step.flow.role === 'owner',
        trx,
      })

      // we check that the connection exists and is the same app
      if (!connection || connection.key !== appKey) {
        throw new BadUserInputError('Connection not found')
      }
    }

    // NOTE: we use this function to first validate the step parameters
    // to avoid misuse and saving invalid step parameters
    if (step.type === 'action') {
      if (lookup.kind === 'hidden') {
        throw new BadUserInputError('Action can only be updated by system')
      }

      const action = lookup.definition as IRawAction
      action.validateStepParameters?.(inputParameters, step.parameters)
    }

    const shouldInvalidate =
      step.key !== key ||
      step.appKey !== appKey ||
      input.status === 'incomplete'

    const stepName = input?.config?.stepName ?? step?.config?.stepName
    const existingConfig = step?.config ?? {}

    // Returns {} when absent so the config spread below preserves any existing
    // marker; throws (rolls back) on an invalid target.
    const endStepConfig = await getEndStepConfigForUpdateStep({
      trx,
      step,
      inputConfig: input.config,
      flowId,
    })

    const { parameters, version } = prepareStepParameters({
      appKey,
      key,
      parameters: inputParameters,
      version: step.version,
      storedEvent: { appKey: step.appKey, key: step.key },
    })

    if (
      step.flow.role !== 'owner' &&
      !(await isConnectionFieldSharedWithFlow({
        flowId,
        appKey,
        connectionId: inputConnection.id,
        parameters,
        trx,
      }))
    ) {
      throw new BadUserInputError('Selected file is not shared with this pipe')
    }

    const updatedStep = await Step.query(trx)
      .patchAndFetchById(id, {
        key,
        appKey,
        connectionId: inputConnection.id,
        parameters,
        version,
        status: shouldInvalidate ? 'incomplete' : step.status,
        updatedBy: context.currentUser.id,
        config: {
          ...existingConfig,
          // NOTE: check for undefined to allow empty string, which defaults to the action/trigger name
          ...(stepName === undefined ? {} : { stepName }),
          ...endStepConfig,
        },
      })
      .withGraphFetched({
        connection: true,
        flow: true,
      })

    /**
     * NOTE: we need to update flow connections for apps with connections:
     * Tiles:
     * 1. add the tile to the flow connections table
     * 2. add the collaborator to the table collaborators table
     *
     * Other connections:
     * 1. add the connection to the flow connections table
     */
    const updatedAppKey = updatedStep?.appKey

    // tiles special handling
    if (updatedAppKey === 'tiles' && updatedStep?.parameters?.tableId) {
      await addFlowTableConnection({
        flowId: updatedStep.flowId,
        tableId: updatedStep.parameters.tableId as string,
        addedBy: context.currentUser.id,
        flowOwnerId: step.flow.userId,
        trx,
      })
    } else if (step.flow.role === 'owner' && updatedStep?.connectionId) {
      await addFlowConnection({
        step: updatedStep,
        addedBy: context.currentUser.id,
        trx,
      })
    }

    // update the flow's last updated
    const updatedFlow = await step.flow.patchLastUpdated({
      flowId: step.flowId,
      updatedBy: context.currentUser.id,
      trx,
    })

    // do this instead of spreading the updatedStep so that it preserves the Model instance
    updatedStep.flow.updatedAt = updatedFlow.updatedAt
    updatedStep.flow.updatedBy = context.currentUser.id

    return updatedStep
  })

  // Not awaited, so analytics never delays the save response.
  void logSendModeChange({
    previous: previousStep,
    updated: step,
    source: 'editor',
  })

  return step
}

export default updateStep
