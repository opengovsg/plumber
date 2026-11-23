import type { Transaction } from 'objection'

import Step from '@/models/step'

export const removeMrfSteps = async (flowId: string, trx?: Transaction) => {
  const executeQueries = async (trx: Transaction) => {
    await Step.lockFlow(flowId, trx)
    // delete all mrf action steps
    await Step.query(trx)
      .where('flow_id', flowId)
      .where('type', 'action')
      .where('key', 'mrfSubmission')
      .delete()

    // reset trigger step parameters
    await Step.query(trx)
      .where('flow_id', flowId)
      .where('type', 'trigger')
      .where('key', 'newSubmission')
      .patch({
        parameters: {},
      })

    // Delete all steps in the reject branch
    await Step.query(trx)
      .where('flow_id', flowId)
      .where('type', 'action')
      .andWhereRaw(`steps.config->'approval'->>'branch' = ?`, ['reject'])
      .delete()

    await Step.resetStepOrdering(flowId, trx)
  }

  if (trx) {
    await executeQueries(trx)
  } else {
    await Step.transaction(executeQueries)
  }
}
