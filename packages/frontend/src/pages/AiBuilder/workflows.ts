import type { PipeNames } from './helpers'

// One entry per workflow the AI recommended or built. A proposal has no pipeId.
// A built pipe carries its pipeId and steps.
// oxlint-disable-next-line typescript/no-explicit-any
export type WorkflowOutput = Record<string, any> & {
  name?: string | null
  pipeId?: string
  // Names can repeat, so each proposal gets its own ID.
  proposalId?: string
}

export const MAX_WORKFLOWS = 5

export const getWorkflowKey = (workflow: WorkflowOutput): string =>
  workflow.pipeId ?? `proposal:${workflow.proposalId ?? workflow.name ?? ''}`

/** Gives each proposal in a reply its own ID, from the reply's message ID. */
export const toProposals = (
  flowStepsList: object[],
  messageId: string,
): WorkflowOutput[] =>
  flowStepsList.map((flowSteps, index) => ({
    ...flowSteps,
    mcpMode: true,
    proposalId: `${messageId}:${index}`,
  }))

const isProposal = (workflow: WorkflowOutput) => !workflow.pipeId

/**
 * Merges the workflows from one turn into the known list.
 * A pipe replaces the proposal with the same name. A new batch of proposals
 * replaces the old unbuilt ones, since the AI re-shows them wholesale.
 */
export const mergeWorkflows = (
  existing: WorkflowOutput[] | undefined,
  incoming: WorkflowOutput[],
): WorkflowOutput[] => {
  const hasNewProposals = incoming.some(isProposal)

  const merged = (existing ?? []).filter(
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

  // Drops the oldest earlier workflows first, so this turn's pipes keep their tabs.
  const incomingKeys = new Set(incoming.map(getWorkflowKey))

  while (merged.length > MAX_WORKFLOWS) {
    const oldestEarlier = merged.findIndex(
      (w) => !incomingKeys.has(getWorkflowKey(w)),
    )

    merged.splice(oldestEarlier === -1 ? 0 : oldestEarlier, 1)
  }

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

interface ResyncStep {
  id: string
  appKey?: string
  key?: string
  type: string
}

/** Lists every pipe's real step IDs, so the model can call step tools after a refresh. */
export const buildStepIdMapping = (
  output: WorkflowOutput | undefined,
  workflows: WorkflowOutput[] | undefined,
): string | null => {
  const pipes = mergeWorkflows(
    workflows,
    output?.pipeId && Array.isArray(output?.steps) ? [output] : [],
  )
    .filter((w) => w.pipeId && Array.isArray(w.steps))
    .map((pipe) => ({
      ...pipe,
      steps: (pipe.steps as ResyncStep[]).filter((s) => s.appKey && s.key),
    }))
    .filter((pipe) => pipe.steps.length > 0)

  if (pipes.length === 0) {
    return null
  }

  return pipes
    .map((pipe) => {
      const lines = pipe.steps
        .map(
          (s, i) => `${i + 1}. ${s.appKey}/${s.key} (${s.type}) — id: ${s.id}`,
        )
        .join('\n')

      return pipes.length === 1 ? lines : `Pipe ${pipe.pipeId}:\n${lines}`
    })
    .join('\n\n')
}

/** Where the viewed workflow sits in the list, for the model's hidden context note. */
export const describeViewedWorkflow = (
  output: WorkflowOutput | undefined,
  workflows: WorkflowOutput[],
) => {
  const viewedKey = output ? getWorkflowKey(output) : null

  return {
    position: workflows.findIndex((w) => getWorkflowKey(w) === viewedKey) + 1,
    total: workflows.length,
    pipeId: output?.pipeId,
    unfinishedPositions: workflows
      .map((w, index) =>
        getWorkflowStatus(w) === 'in-progress' ? index + 1 : null,
      )
      .filter((position): position is number => position !== null),
  }
}

/** Adds the names of built pipes to the names the user selected. */
export const withWorkflowPipeNames = (
  pipeNames: PipeNames | undefined,
  workflows: WorkflowOutput[],
): PipeNames => {
  const names: PipeNames = { ...pipeNames }

  for (const { pipeId, name } of workflows) {
    if (pipeId && name) {
      names[pipeId.toLowerCase()] = name
    }
  }

  return names
}
