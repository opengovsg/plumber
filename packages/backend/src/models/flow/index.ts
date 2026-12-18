import type { IFlowAiBuilderSuggestion, IFlowCollabRole } from '@plumber/types'
import type { ModelOptions, QueryContext, Transaction } from 'objection'
import { ValidationError } from 'objection'

import { BadUserInputError, ForbiddenError } from '@/errors/graphql-errors'
import { doesActionProcessFiles } from '@/helpers/actions'

import Base from '../base'
import Execution from '../execution'
import FlowCollaborator from '../flow-collaborators'
import FlowConnections from '../flow-connections'
import FlowTransfer from '../flow-transfers'
import type ExtendedQueryBuilder from '../query-builder'
import Step from '../step'
import User from '../user'
import BaseFlow from './base'

class Flow extends BaseFlow {
  steps!: Step[]
  executions?: Execution[]
  testExecution?: Execution
  user!: User
  collaborators?: FlowCollaborator[]

  // for typescript support when creating FlowCollaborator row in insertGraph
  role?: IFlowCollabRole
  lastAccessedAt?: string

  static relationMappings = () => ({
    steps: {
      relation: Base.HasManyRelation,
      modelClass: Step,
      join: {
        from: 'flows.id',
        to: 'steps.flow_id',
      },
      filter(builder: ExtendedQueryBuilder<Step>) {
        builder.orderBy('position', 'asc')
      },
    },
    executions: {
      relation: Base.HasManyRelation,
      modelClass: Execution,
      join: {
        from: `${this.tableName}.id`,
        to: `${Execution.tableName}.flow_id`,
      },
    },
    user: {
      relation: Base.BelongsToOneRelation,
      modelClass: User,
      join: {
        from: `${this.tableName}.user_id`,
        to: `${User.tableName}.id`,
      },
    },
    pendingTransfer: {
      relation: Base.BelongsToOneRelation,
      modelClass: FlowTransfer,
      join: {
        from: `${this.tableName}.id`,
        to: `${FlowTransfer.tableName}.flow_id`,
      },
      filter(builder: ExtendedQueryBuilder<FlowTransfer>) {
        builder.where('status', 'pending')
      },
    },
    testExecution: {
      relation: Base.BelongsToOneRelation,
      modelClass: Execution,
      join: {
        from: `${this.tableName}.test_execution_id`,
        to: `${Execution.tableName}.id`,
      },
    },
    collaborators: {
      relation: Base.HasManyRelation,
      modelClass: FlowCollaborator,
      join: {
        from: `${this.tableName}.id`,
        to: `${FlowCollaborator.tableName}.flow_id`,
      },
      filter(builder: ExtendedQueryBuilder<FlowCollaborator>) {
        builder.whereNull('deleted_at')
      },
    },
    flowConnections: {
      relation: Base.HasManyRelation,
      modelClass: FlowConnections,
      join: {
        from: `${this.tableName}.id`,
        to: `${FlowConnections.tableName}.flow_id`,
      },
    },
  })

  static hasAccess = async (
    userId: string,
    flowId: string,
  ): Promise<void | never> => {
    const flow = await this.query().findOne({
      id: flowId,
      user_id: userId,
    })

    if (!flow) {
      throw new ForbiddenError('You do not have access to this flow')
    }
  }

  async lastInternalId() {
    const lastExecution = await this.$relatedQuery('executions')
      .orderBy('created_at', 'desc')
      .limit(1)
      .first()

    return lastExecution ? (lastExecution as Execution).internalId : null
  }

  async lastInternalIds(itemCount = 50) {
    const lastExecutions = await this.$relatedQuery('executions')
      .select('internal_id')
      .orderBy('created_at', 'desc')
      .limit(itemCount)

    return lastExecutions.map((execution) => execution.internalId)
  }

  async $beforeUpdate(
    opt: ModelOptions,
    queryContext: QueryContext,
  ): Promise<void> {
    await super.$beforeUpdate(opt, queryContext)

    if (!this.active) {
      return
    }

    const oldFlow = opt.old as Flow

    const incompleteStep = await oldFlow
      .$relatedQuery('steps', queryContext.transaction)
      .findOne({
        status: 'incomplete',
      })

    if (incompleteStep) {
      throw new ValidationError({
        message: 'All steps should be completed before updating flow status!',
        type: 'incompleteStepsError',
      })
    }

    const allSteps = await oldFlow.$relatedQuery(
      'steps',
      queryContext.transaction,
    )

    if (allSteps.length < 2) {
      throw new ValidationError({
        message:
          'There should be at least one trigger and one action steps in the flow!',
        type: 'insufficientStepsError',
      })
    }

    return
  }

  async getTriggerStep(trx?: Transaction): Promise<Step> {
    const triggerStep = await this.$relatedQuery('steps', trx).findOne({
      type: 'trigger',
    })

    if (!triggerStep) {
      throw new Error(`Flow ${this.id} has no trigger step`)
    }

    return triggerStep
  }

  async containsFileProcessingActions(): Promise<boolean> {
    // Users are testing unpublished flows; better to assume there might be a
    // file processing action added sometime before publishing.
    if (!this.active) {
      return true
    }

    const actionSteps = await this.$relatedQuery('steps').where(
      'type',
      'action',
    )

    const actionFileFlags = await Promise.all(
      actionSteps.map(async (step) => await doesActionProcessFiles(step)),
    )

    return actionFileFlags.some(Boolean)
  }

  static hasCollaborators = async ({
    flowId,
    trx,
  }: {
    flowId: string
    trx?: Transaction
  }) => {
    const collaborators = await FlowCollaborator.query(trx)
      .where({
        flow_id: flowId,
      })
      .whereNull('deleted_at')

    return collaborators.length > 0
  }

  /**
   * IMPORTANT: Bypasses the model so updated_at stays unchanged. A bump would
   * make assertNotUpdatedSince reject edits from collaborators with the Pipe open.
   */
  static async incrementDuplicateCount(
    flowId: string,
    trx: Transaction,
  ): Promise<void> {
    await trx(this.tableName)
      .where('id', flowId)
      .update({
        config: trx.raw(
          `jsonb_set(
            COALESCE(config, '{}'::jsonb),
            '{duplicateCount}',
            to_jsonb(COALESCE(config->>'duplicateCount', '0')::int + 1),
            true
          )`,
        ),
      })
  }

  /**
   * Writes only the suggested path, so a concurrent edit to other config keys
   * is kept. Bypasses the model so this system write leaves updated_at alone.
   */
  static async saveAiBuilderSuggestions(
    flowId: string,
    suggested: IFlowAiBuilderSuggestion[],
    trx: Transaction,
  ): Promise<void> {
    await trx(this.tableName)
      .where('id', flowId)
      .update({
        config: trx.raw(
          `jsonb_set(config, '{aiBuilderConfig,suggested}', ?::jsonb)`,
          [JSON.stringify(suggested)],
        ),
      })
  }

  async patchLastUpdated({
    flowId,
    updatedBy,
    trx,
  }: {
    flowId: string
    updatedBy: string
    trx?: Transaction
  }) {
    return await this.$query(trx).patchAndFetchById(flowId, {
      updatedAt: new Date().toISOString(),
      updatedBy,
    })
  }

  assertNotUpdatedSince(clientUpdatedAt: string, updatedBy: string) {
    const inputTimestamp = Number(clientUpdatedAt)
    const flowTimestamp = new Date(this.updatedAt).getTime()
    const flowLastUpdatedBy = this.updatedBy

    // return early if the flow was last updated by the same user
    // avoid potential issues where its a valid update by the same user
    // but the client timestamp is not updated due to race condition or network issues
    if (flowLastUpdatedBy === updatedBy) {
      return true
    }

    if (isNaN(inputTimestamp) || inputTimestamp !== flowTimestamp) {
      throw new BadUserInputError(
        'This Pipe has been edited by another user. Please refresh the page to see the latest changes and try again.',
      )
    }
  }
}

export default Flow
