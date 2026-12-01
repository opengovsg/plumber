import { IStepConfig } from '@plumber/types'
import { raw } from 'objection'

import apps from '@/apps'
import {
  remapEndStepIdsOnDuplicateBranch,
  sanitizeServerSideConfig,
} from '@/apps/toolbox/common/validate-end-step'
import { BadUserInputError } from '@/errors/graphql-errors'
import { assertStepTileAccess } from '@/helpers/assert-step-tile-access'
import { getStepVersion } from '@/helpers/get-step-version'
import Step from '@/models/step'
import { getConnection } from '@/services/connection'

import type { MutationResolvers } from '../__generated__/types.generated'

const duplicateBranch: NonNullable<
  MutationResolvers['duplicateBranch']
> = async (_parent, params, context) => {
  const { input } = params
  if (!input) {
    throw new BadUserInputError('Missing input')
  }
  const flowId = input.flow?.id
  const flowUpdatedAt = input.flow?.updatedAt
  const firstPreviousStepId = input.previousStep?.id
  if (!flowId || !flowUpdatedAt) {
    throw new BadUserInputError('Missing flow')
  }
  if (!firstPreviousStepId) {
    throw new BadUserInputError('Missing previousStep')
  }
  if (!input.steps) {
    throw new BadUserInputError('Missing steps')
  }
  const inputSteps = input.steps

  return await Step.transaction(async (trx) => {
    await trx.raw('SET TRANSACTION ISOLATION LEVEL SERIALIZABLE;')

    // validate user has access to the flow AND
    // that the flow has not been updated since the client last fetched it
    const flow = await context.currentUser
      .withAccessibleFlows({ trx, requiredRole: 'editor' })
      .findOne({
        id: flowId,
      })
      .throwIfNotFound()

    flow.assertNotUpdatedSince(flowUpdatedAt, context.currentUser.id)

    // create all the steps in the transaction so that if any fails
    // this entire query fails
    const newSteps: Step[] = []
    let previousStepId = firstPreviousStepId
    for (const branchStep of inputSteps) {
      if (!branchStep) {
        throw new BadUserInputError('Missing step')
      }
      const { connection, key, appKey, parameters, config } = branchStep

      // if connectionId is specified, verify that the connection exists
      // and the user has the appropriate permissions to use it
      // user has to be an editor in the pipe
      if (connection?.id) {
        /**
         * NOTE: with collaborators,
         * Owner can use existing connections or add new connections to the pipe
         * Editor can only use existing connections that have been shared to the pipe
         * (TODO: phase 2) Editor will be able to add their own connections
         */
        const verifiedConnection = await getConnection({
          context,
          connectionId: connection?.id,
          flowId: flow.id,
          includeOwnConnections: flow.role === 'owner',
          trx,
        })

        // Legacy steps can retain a connection after switching to an app without
        // auth.
        if (
          !verifiedConnection ||
          (appKey && apps[appKey]?.auth && verifiedConnection.key !== appKey)
        ) {
          throw new BadUserInputError('Connection not found')
        }
      }

      const previousStep = await flow
        .$relatedQuery('steps', trx)
        .findOne({
          id: previousStepId,
        })
        .throwIfNotFound()

      await flow
        .$relatedQuery('steps', trx)
        .patch({
          position: raw(`position + 1`),
        })
        .where('position', '>=', previousStep.position + 1)

      // A copied endStepId still points at the SOURCE step, not this new
      // copy. Stripping it here lets the DB-derived post-pass remap set the
      // correct copied id instead.
      const sanitizedConfig = sanitizeServerSideConfig(config as IStepConfig)

      const step = await flow.$relatedQuery('steps', trx).insertAndFetch({
        key: key ?? undefined,
        appKey: appKey ?? undefined,
        type: 'action',
        position: previousStep.position + 1,
        parameters: parameters ?? undefined,
        connectionId: connection?.id ?? undefined,
        config: sanitizedConfig,
        version: getStepVersion(appKey ?? undefined, key ?? undefined),
      })

      await assertStepTileAccess({
        userId: context.currentUser.id,
        appKey: step.appKey,
        parameters: step.parameters,
        trx,
      })

      newSteps.push(step)
      previousStepId = step.id

      // NOTE: slight difference from createStep where createStep
      // may need to add to flow_connections, but duplicateBranch does not
      // as the connection would have already been added when the step
      // was created in the original branch
    }

    // Remaps intra-selection endStepId markers onto the copies (DB-derived).
    // A marker pointing outside the selection leaves the copy marker-less.
    await remapEndStepIdsOnDuplicateBranch({
      trx,
      flow,
      previousStepId: firstPreviousStepId,
      newSteps,
    })

    const updatedFlow = await flow.patchLastUpdated({
      flowId: flow.id,
      updatedBy: context.currentUser.id,
      trx,
    })

    return {
      steps: newSteps,
      flow: {
        updatedAt: updatedFlow.updatedAt,
      },
    }
  })
}

export default duplicateBranch
