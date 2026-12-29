import type { Transaction } from 'objection'

import Flow from '@/models/flow'
import Step from '@/models/step'

/**
 * Locks a step, then its pipe, so a timestamp check on the returned pipe sees every committed edit.
 *
 * IMPORTANT: Keep renameStep's order (step, then pipe) so concurrent saves cannot deadlock.
 * NO KEY UPDATE lets execution inserts that reference these rows proceed.
 */
export const lockStepAndPipe = async ({
  stepId,
  pipeId,
  trx,
}: {
  stepId: string
  pipeId: string
  trx: Transaction
}): Promise<{ step: Step; pipe: Flow }> => {
  const step = await Step.query(trx)
    .forNoKeyUpdate()
    .findOne({ id: stepId, flow_id: pipeId })
    .throwIfNotFound()

  const pipe = await Flow.query(trx)
    .forNoKeyUpdate()
    .findById(pipeId)
    .throwIfNotFound()

  return { step, pipe }
}
