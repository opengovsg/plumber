import { URL } from 'node:url'

import { raw, ref, ValidationError } from 'objection'
import type {
  RelatedQueryBuilder,
  QueryBuilder,
  Transaction,
  JSONSchema,
  ModelOptions,
  Pojo,
  QueryContext,
  StaticHookArguments,
} from 'objection'

import apps from '@/apps'
import appConfig from '@/config/app'
import { assertStepParametersWithinLimits } from '@/helpers/step-parameter-limits'

import Base from '../base'
import Connection from '../connection'
import ExecutionStep, {
  NEWEST_FIRST_WITHOUT_CREATED_AT_INDEX,
} from '../execution-step'
import Flow from '../flow'
import BaseStep from './base'

// App servers stamp created_at with their own clocks, which can drift apart.
const CLOCK_SKEW_MARGIN_MS = 60_000

export interface StepContext {
  shouldBypassBeforeUpdateHook?: boolean
}

/**
 * Serializes step writes with publishing, which updates the same flow rows.
 * NO KEY UPDATE still lets execution inserts take their foreign key lock.
 *
 * IMPORTANT: Do not filter by `active` in the locking query. Postgres does not
 * lock rows that the filter excludes.
 */
async function lockFlowsAndAssertNotActive(
  flowsQuery: QueryBuilder<Flow, Flow[]>,
): Promise<void> {
  const flows = await flowsQuery
    .select('flows.active')
    .orderBy('flows.id')
    .forNoKeyUpdate()

  if (flows.some((flow) => flow.active === true)) {
    throw new ValidationError({
      message: 'Cannot edit published pipe.',
      type: 'editingPublishedPipeError',
    })
  }
}

class Step extends BaseStep {
  connection?: Connection
  flow!: Flow
  executionSteps!: ExecutionStep[]

  static get virtualAttributes() {
    return ['iconUrl', 'webhookUrl']
  }

  static relationMappings = () => ({
    flow: {
      relation: Base.BelongsToOneRelation,
      modelClass: Flow,
      join: {
        from: 'steps.flow_id',
        to: 'flows.id',
      },
    },
    connection: {
      relation: Base.HasOneRelation,
      modelClass: Connection,
      join: {
        from: 'steps.connection_id',
        to: 'connections.id',
      },
    },
    executionSteps: {
      relation: Base.HasManyRelation,
      modelClass: ExecutionStep,
      join: {
        from: 'steps.id',
        to: 'execution_steps.step_id',
      },
    },
  })

  get iconUrl() {
    if (!this.appKey) {
      return null
    }

    return `${appConfig.baseUrl}/apps/${this.appKey}/assets/favicon.svg`
  }

  get webhookUrl() {
    if (
      !this.appKey ||
      !['webhook', 'formsg', 'gathersg'].includes(this.appKey) ||
      this.type === 'action'
    ) {
      return null
    }

    const url = new URL(`/webhooks/${this.flowId}`, appConfig.webhookUrl)

    return url.toString()
  }

  get isTrigger(): boolean {
    return this.type === 'trigger'
  }

  get isAction(): boolean {
    return this.type === 'action'
  }

  getApp() {
    if (!this.appKey) {
      return null
    }

    return apps[this.appKey]
  }

  async getLastExecutionStep({
    executionId,
    testRunOnly,
    additionalFilter,
    iteration,
  }: {
    executionId?: string
    testRunOnly?: boolean
    additionalFilter?: (qb: RelatedQueryBuilder<ExecutionStep>) => void
    iteration?: number
  }) {
    if (testRunOnly && this.isTrigger && !executionId && !iteration) {
      return this.getLastTestRunTriggerExecutionStep(additionalFilter)
    }

    const query = this.$relatedQuery('executionSteps')
      .orderByRaw(NEWEST_FIRST_WITHOUT_CREATED_AT_INDEX)
      .limit(1)
      .where(true)
      .first()

    if (testRunOnly) {
      query.withGraphJoined('execution').andWhere('test_run', true)
    }

    if (executionId) {
      query.andWhere('execution_id', executionId)
    }

    if (additionalFilter) {
      // Objection's query builder generics can't express the exact shape of
      // `query` after chaining orderBy/limit/where/first(), so this is a
      // trusted-caller escape hatch rather than a real null/undefined case.
      additionalFilter(query as unknown as RelatedQueryBuilder<ExecutionStep>)
    }

    if (iteration) {
      query.andWhere(
        raw(`(execution_steps.metadata ->> 'iteration')::int = ?`, [iteration]),
      )
    }

    const lastExecutionStep = await query

    if (lastExecutionStep?.appKey !== this.appKey) {
      return
    }

    return lastExecutionStep
  }

  /**
   * Reads test executions first, so Postgres cannot walk all of execution_steps looking for rare test-run rows.
   */
  private async getLastTestRunTriggerExecutionStep(
    additionalFilter?: (qb: RelatedQueryBuilder<ExecutionStep>) => void,
  ) {
    const lastInExecution = ExecutionStep.query()
      .where('execution_steps.execution_id', ref('executions.id'))
      // Casting hides the step_id index, which re-reads every row of the step for each test execution.
      .whereRaw('execution_steps.step_id::text = ?', [this.id])
      .orderByRaw(NEWEST_FIRST_WITHOUT_CREATED_AT_INDEX)
      .limit(1)

    if (additionalFilter) {
      additionalFilter(
        lastInExecution as unknown as RelatedQueryBuilder<ExecutionStep>,
      )
    }

    const lastExecutionStep = await ExecutionStep.query()
      .select('execution_steps.*')
      .from('executions')
      .joinRaw('CROSS JOIN LATERAL (?) AS execution_steps', [
        lastInExecution.toKnexQuery(),
      ])
      .where('executions.flow_id', this.flowId)
      .where('executions.test_run', true)
      // Older test executions cannot contain this step, e.g. after a trigger is replaced.
      .where(
        'executions.created_at',
        '>=',
        new Date(
          new Date(this.createdAt).getTime() - CLOCK_SKEW_MARGIN_MS,
        ).toISOString(),
      )
      .whereNull('executions.deleted_at')
      .orderBy('executions.created_at', 'desc')
      .limit(1)
      .first()

    if (lastExecutionStep?.appKey !== this.appKey) {
      return
    }

    return lastExecutionStep
  }

  async getNextStep() {
    const flow = await this.$relatedQuery('flow')

    const nextImmediateStep = await flow
      .$relatedQuery('steps')
      .findOne({ position: this.position + 1 })

    if (!nextImmediateStep) {
      return
    }

    const isCurrentStepInMrfRejectionBranch =
      this.config.approval?.branch === 'reject'

    const isNextStepInMrfRejectionBranch =
      nextImmediateStep.config.approval?.branch === 'reject'

    if (isCurrentStepInMrfRejectionBranch) {
      /**
       * If the current step is in the rejection branch, return the next step in the rejection branch
       */
      if (
        isNextStepInMrfRejectionBranch &&
        this.config.approval?.stepId ===
          nextImmediateStep.config.approval?.stepId
      ) {
        return nextImmediateStep
      }

      /**
       * If the next step is not in the rejection branch, return undefined
       */
      return
    }

    /**
     * If the current step and next step are not in the rejection branch, return the next step
     */
    if (!isNextStepInMrfRejectionBranch) {
      return nextImmediateStep
    }

    /**
     * If the next step is in a rejection branch, skip to the next mrf action step
     */
    const nextMrfStep = await Step.query()
      .where('flow_id', flow.id)
      .andWhere('type', 'action')
      .andWhere('key', 'mrfSubmission')
      .andWhere('position', '>', nextImmediateStep.position)
      .orderBy('position', 'asc')
      .first()

    return nextMrfStep
  }

  getTriggerCommand() {
    const { appKey, key, isTrigger } = this

    if (!isTrigger || !appKey || !key) {
      return null
    }

    const command = apps[appKey].triggers?.find(
      (trigger) => trigger.key === key,
    )

    return command
  }

  getActionCommand() {
    const { appKey, key, isAction } = this

    if (!isAction || !appKey || !key) {
      return null
    }

    const command = apps[appKey].actions?.find((action) => action.key === key)

    return command
  }

  /**
   * Takes the Step hooks' flow lock up front.
   *
   * IMPORTANT: Call this before a conditional step write in a READ COMMITTED
   * transaction. The hook locks only flows of rows it finds, but the write can
   * then match rows committed in between.
   */
  static async lockFlow(flowId: string, trx: Transaction): Promise<void> {
    await Flow.query(trx).findById(flowId).forNoKeyUpdate()
  }

  // Reset step ordering in case of mass deletion or reordering
  static async resetStepOrdering(flowId: string, trx?: Transaction) {
    const allSteps = await Step.query(trx)
      .where('flow_id', flowId)
      .where('type', 'action')
      .orderBy('position', 'asc')

    for (let i = 0; i < allSteps.length; i++) {
      const currStep = allSteps[i]

      if (currStep.position !== i + 2) {
        await Step.query(trx)
          .findById(currStep.id)
          .patch({
            // actions start from 2 (after the trigger step)
            position: i + 2,
          })
      }
    }
  }

  // Runs before Objection's recursive validation and clone of the input.
  $beforeValidate(
    jsonSchema: JSONSchema,
    json: Pojo,
    opt: ModelOptions,
  ): JSONSchema {
    assertStepParametersWithinLimits(json.parameters)

    return super.$beforeValidate(jsonSchema, json, opt)
  }

  // IMPORTANT: also check in the write hooks. Model instances skip validation,
  // and the static beforeUpdate below can be bypassed.
  async $beforeInsert(queryContext: QueryContext): Promise<void> {
    assertStepParametersWithinLimits(this.parameters)
    await super.$beforeInsert(queryContext)
  }

  async $beforeUpdate(
    opts: ModelOptions,
    queryContext: QueryContext,
  ): Promise<void> {
    assertStepParametersWithinLimits(this.parameters)
    await super.$beforeUpdate(opts, queryContext)
  }

  static async beforeUpdate(args: StaticHookArguments<Step>): Promise<void> {
    await super.beforeUpdate(args)

    // bypass check when step error can be rectified by just updating the step parameters
    const queryContext = args.context as StepContext

    if (queryContext.shouldBypassBeforeUpdateHook) {
      return
    }

    // We _have_ to use asFindQuery here instead of iterating through
    // args.inputItems (like in beforeInsert), because patch queries don't
    // provide the full object - fields like flowId will be undefined.
    // Furthermore, we use patchAndFetchById from the root so args.items will
    // be empty.
    //
    // Luckily, we _shouldn't_ run into the same problem as beforeInsert: patch
    // or update queries should _not_ start _purely_ from the root ("purely"
    // means we exclude the ...byId() functions like patchAndFetchById; those
    // don't count as starting from the root because they filter first) unless
    // we want to update _all_ steps.
    await lockFlowsAndAssertNotActive(
      Flow.query(args.transaction).whereIn(
        'flows.id',
        args.asFindQuery().select('steps.flow_id'),
      ),
    )
  }

  static async beforeInsert(args: StaticHookArguments<Step>): Promise<void> {
    await super.beforeInsert(args)

    // Footgun: we avoid asFindQuery because some valid inserts start from the
    // root (e.g. Step.query().insert(...)), which results in asFindQuery
    // returning _all_ steps in the DB.
    await lockFlowsAndAssertNotActive(
      Flow.query(args.transaction).findByIds(
        args.inputItems.map((step) => step.flowId),
      ),
    )
  }

  /**
   * This hook transforms step parameters to ensure the frontend always receives
   * data in the latest format, even when the database contains legacy formats.
   *
   * This approach allows zero-downtime migrations without database updates.
   */
  $afterFind(): void {
    if (!this.appKey) {
      return
    }

    const app = apps[this.appKey]

    if (app?.stepTransformer && this.key && this.parameters) {
      this.parameters = app.stepTransformer.transformStepParameters(
        this.key,
        this.parameters,
        this.version,
      )
    }
  }
}

export default Step
