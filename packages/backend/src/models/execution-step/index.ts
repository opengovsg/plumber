import { raw } from 'objection'

import appConfig from '@/config/app'

import Base from '../base'
import Execution from '../execution'
import Step from '../step'
import BaseExecutionStep from './base'

/**
 * Sorts newest first without letting Postgres walk execution_steps_created_at_index across the whole table.
 */
export const NEWEST_FIRST_WITHOUT_CREATED_AT_INDEX =
  "execution_steps.created_at + interval '0' desc"

class ExecutionStep extends BaseExecutionStep {
  step!: Step
  execution?: Execution

  static get virtualAttributes() {
    return ['iconUrl']
  }

  static relationMappings = () => ({
    execution: {
      relation: Base.BelongsToOneRelation,
      modelClass: Execution,
      join: {
        from: 'execution_steps.execution_id',
        to: 'executions.id',
      },
    },
    step: {
      relation: Base.BelongsToOneRelation,
      modelClass: Step,
      join: {
        from: 'execution_steps.step_id',
        to: 'steps.id',
      },
    },
  })

  get isFailed() {
    return this.status === 'failure'
  }

  get iconUrl() {
    if (!this.appKey) {
      return null
    }

    return `${appConfig.baseUrl}/apps/${this.appKey}/assets/favicon.svg`
  }

  static async getLatestFailedStep(
    executionId: string,
  ): Promise<ExecutionStep | undefined> {
    return (
      ExecutionStep.query()
        .where('execution_id', executionId)
        .where('status', 'failure')
        .orderByRaw(NEWEST_FIRST_WITHOUT_CREATED_AT_INDEX)
        // IMPORTANT: Objection's first() adds no LIMIT, so Postgres would return every failed row.
        .limit(1)
        .first()
    )
  }

  static async patchIterationStatus(
    executionId: string,
    iteration: number,
    status: 'success' | 'failure' | 'partial-success' | null,
  ) {
    const updateData =
      status === null
        ? {
            metadata: raw(
              `jsonb_set(metadata, '{iterationStatus,iteration_${iteration}}', 'null'::jsonb, true)`,
            ),
          }
        : {
            metadata: raw(
              `jsonb_set(metadata, '{iterationStatus,iteration_${iteration}}', to_jsonb(?::text), true)`,
              [status],
            ),
          }

    return await ExecutionStep.query()
      .where('execution_id', executionId)
      .where('app_key', 'toolbox')
      .where('key', 'forEach')
      .patch(updateData)
  }

  static async getIterationSteps(executionId: string, iteration: number) {
    return await ExecutionStep.query()
      .select('execution_steps.*', 'latest_steps.min_created_at')
      .with('latest_steps', (builder) => {
        builder
          .select(
            'step_id',
            raw('MAX(created_at) as max_created_at'),
            raw('MIN(created_at) as min_created_at'),
          )
          .from('execution_steps')
          .where('execution_id', executionId)
          .groupBy('step_id')
          .groupBy(
            raw(`
              CASE
                WHEN metadata = '{}'::jsonb THEN NULL
                ELSE metadata ->> 'iteration'
              END
            `),
          )
      })
      .join('latest_steps', (builder) => {
        builder
          .on('execution_steps.step_id', '=', 'latest_steps.step_id')
          .andOn(
            'execution_steps.created_at',
            '=',
            'latest_steps.max_created_at',
          )
      })
      .where('execution_steps.execution_id', executionId)
      .where(
        raw(`(execution_steps.metadata ->> 'iteration')::int = ?`, [iteration]),
      )
      .orderBy('latest_steps.min_created_at', 'asc')
  }

  /**
   * checks the state of the for-each execution by looking at the iterationStatus
   * metadata field
   *
   * returns:
   * - isIterationStatusSaved: boolean
   *   false when the given iteration has finished but its status is missing
   * - hasLastIterationRun: boolean
   *   mainly used during retry to determine whether to set the execution to status to success
   * - areAllStepsSuccessful: boolean
   */
  static async getForEachExecutionState(
    executionId: string,
    iteration: number,
  ) {
    const forEachStep = await ExecutionStep.query()
      .where('execution_id', executionId)
      .where('app_key', 'toolbox')
      .where('key', 'forEach')
      .first()

    const iterationStatus = forEachStep?.metadata?.iterationStatus

    return {
      isIterationStatusSaved:
        iterationStatus?.[`iteration_${iteration}`] != null,
      hasLastIterationRun:
        iterationStatus &&
        Object.values(iterationStatus).every((value) => value !== null),
      areAllStepsSuccessful:
        iterationStatus &&
        Object.values(iterationStatus).every(
          (value) => value === 'success' || value === 'partial-success',
        ),
    }
  }
}

export default ExecutionStep
