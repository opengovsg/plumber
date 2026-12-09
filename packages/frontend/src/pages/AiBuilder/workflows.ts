// One entry per workflow the AI recommended or built. A proposal has no pipeId.
// A built pipe carries its pipeId and steps.
// oxlint-disable-next-line typescript/no-explicit-any
export type WorkflowOutput = Record<string, any> & {
  name?: string | null
  pipeId?: string
}

export const MAX_WORKFLOWS = 5

export const getWorkflowKey = (workflow: WorkflowOutput): string =>
  workflow.pipeId ?? `proposal:${workflow.name ?? ''}`

const isProposal = (workflow: WorkflowOutput) => !workflow.pipeId

/**
 * Merges the workflows from one turn into the known list.
 * A pipe replaces the proposal with the same name. A new batch of proposals
 * replaces the old unbuilt ones, since the AI re-shows them wholesale.
 */
export function mergeWorkflows(
  existing: WorkflowOutput[] | undefined,
  incoming: WorkflowOutput[],
): WorkflowOutput[] {
  const hasNewProposals = incoming.some(isProposal)
  let merged = (existing ?? []).filter(
    (workflow) => !(hasNewProposals && isProposal(workflow)),
  )
  for (const workflow of incoming) {
    if (isProposal(workflow)) {
      const alreadyBuilt = merged.some(
        (w) => !isProposal(w) && w.name === workflow.name,
      )
      if (!alreadyBuilt) {
        merged.push(workflow)
      }
      continue
    }
    const pipeIndex = merged.findIndex((w) => w.pipeId === workflow.pipeId)
    if (pipeIndex !== -1) {
      merged[pipeIndex] = workflow
      continue
    }
    const proposalIndex = merged.findIndex(
      (w) => isProposal(w) && w.name === workflow.name,
    )
    if (proposalIndex !== -1) {
      merged[proposalIndex] = workflow
    } else {
      merged.push(workflow)
    }
  }
  merged = merged.slice(0, MAX_WORKFLOWS)
  return merged
}

// A proposal is not built yet, so it has no progress to report.
export const getWorkflowStatus = (
  workflow: WorkflowOutput,
): 'complete' | 'in-progress' | 'proposal' => {
  if (!workflow.pipeId) {
    return 'proposal'
  }
  const steps: Array<{ status?: string }> = workflow.steps ?? []
  return steps.length > 0 && steps.every((step) => step.status === 'completed')
    ? 'complete'
    : 'in-progress'
}
