import type { IJSONObject, IStepConfig } from '@plumber/types'
import { raw } from 'objection'
import type { Transaction } from 'objection'

import { fillFlowOwnerEmailDefaults } from '@/helpers/flow-owner-email-defaults'
import { getStepVersion } from '@/helpers/get-step-version'
import { validateApprovalConfig } from '@/helpers/validate-approval-config'
import type Flow from '@/models/flow'
import type Step from '@/models/step'

export interface CreateActionStepCoreInput {
  trx: Transaction
  flow: Flow
  previousStep: Step
  updatedBy: string
  // The GraphQL createStep path inserts empty placeholder steps without these.
  appKey?: string
  key?: string
  parameters?: IJSONObject
  config?: IStepConfig
  connectionId?: string
}

export class InvalidApprovalConfigError extends Error {}

/**
 * Shared by the GraphQL createStep resolver and the AI Builder's create_step
 * MCP tool, so approval-branch position math (see validateApprovalConfig)
 * can't drift between the two independently-maintained call sites.
 *
 * IMPORTANT: callers keep the If-block upgrade and end-step fixup. GraphQL
 * upgrades after this insert and MCP upgrades before it, so the order differs.
 */
export const createActionStepCore = async ({
  trx,
  flow,
  previousStep,
  updatedBy,
  appKey,
  key,
  parameters,
  config,
  connectionId,
}: CreateActionStepCoreInput): Promise<Step> => {
  const validationResult = await validateApprovalConfig(
    config ?? {},
    previousStep,
    trx,
  )

  if (!validationResult.isApprovalConfigValid) {
    throw new InvalidApprovalConfigError('Invalid approval config')
  }

  await flow
    .$relatedQuery('steps', trx)
    .patch({ position: raw('position + 1') })
    .where('position', '>=', validationResult.newStepPosition)

  return flow.$relatedQuery('steps', trx).insertAndFetch({
    key,
    appKey,
    type: 'action',
    position: validationResult.newStepPosition,
    parameters: await fillFlowOwnerEmailDefaults({
      appKey,
      key,
      parameters: parameters ?? {},
      getFlowOwnerEmail: async () =>
        (await flow.$relatedQuery('user', trx).throwIfNotFound()).email,
    }),
    connectionId,
    config: config ?? {},
    version: getStepVersion(appKey, key),
    updatedBy,
  })
}
