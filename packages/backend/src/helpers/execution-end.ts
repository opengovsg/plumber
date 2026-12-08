import type { StepErrorKind } from '@plumber/types'

import type Execution from '@/models/execution'

import { incrementMetric } from './metrics'

type ExecutionOutcome = 'success' | StepErrorKind

const OUTCOME_TAGS: Record<ExecutionOutcome, string> = {
  success: 'success',
  config: 'failure-config',
  'third-party': 'failure-third-party',
  internal: 'failure-internal',
}

/**
 * Feeds the pipe-run SLA, which counts real runs only.
 */
export const countExecutionEnd = (
  ended: Pick<Execution, 'testRun'> | undefined,
  outcome: ExecutionOutcome,
): void => {
  if (!ended || ended.testRun) {
    return
  }

  incrementMetric('plumber.executions.ended', {
    outcome: OUTCOME_TAGS[outcome],
  })
}
