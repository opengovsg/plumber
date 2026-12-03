import type { IJSONObject, IRawAction } from '@plumber/types'

import apps from '@/apps'
import { APP_KEY as DATABRICKS_APP_KEY } from '@/apps/databricks/common/constants'
import { parseFormIdFormat } from '@/apps/formsg/auth/verify-credentials'
import type { FormSchema } from '@/apps/formsg/common/types'
import { fetchFormSchema } from '@/apps/formsg/triggers/new-submission/fetch-form-schema'
import { ForbiddenError } from '@/errors/graphql-errors'
import { UserFacingError } from '@/errors/user-facing-error'
import { assertStepTileAccess } from '@/helpers/assert-step-tile-access'
import globalVariable from '@/helpers/global-variable'
import logger from '@/helpers/logger'
import { withTimeout } from '@/helpers/with-timeout'
import Connection from '@/models/connection'
import Flow from '@/models/flow'
import FlowConnections from '@/models/flow-connections'
import Step from '@/models/step'
import type User from '@/models/user'
import { verifyConnection } from '@/services/connection'
import { lookupStepDefinition } from '@/services/step-definition'

import { registerConnectionService } from './register-connection'
import { appendStepAiBuilderEvent } from './step-ai-builder-config'
import { verifyConnectionRegistrationService } from './verify-connection-registration'

export interface UpdateStepParametersInput {
  user: User
  pipeId: string
  stepId: string
  parameters: Record<string, unknown>
  connectionId?: string
  traceId?: string
}

export interface FormField {
  id: string
  title: string
  fieldType: string
}

export interface McpUpdateStepParametersResult {
  step: Step
  connectionRegistered?: boolean
  connectionConflict?: boolean
  connectionConflictMessage?: string
  connectionError?: string
  formFields?: FormField[]
}

async function fetchFormSchemaForStep(
  user: User,
  stepId: string,
  connectionId: string,
): Promise<FormSchema> {
  const step = await Step.query().findById(stepId)
  if (!step) {
    throw new Error('Step not found')
  }

  const connection = await Connection.query().findById(connectionId)
  if (!connection) {
    throw new Error('Connection not found')
  }

  const app = apps[step.appKey ?? '']
  if (!app) {
    throw new Error('App not found')
  }

  const flow = await Flow.query().findById(step.flowId)
  if (!flow) {
    throw new Error('Flow not found')
  }

  const $ = await globalVariable({ connection, app, flow, user })
  const formId = parseFormIdFormat($)
  if (!formId) {
    throw new Error('Form ID not found in connection auth data')
  }

  return fetchFormSchema($, formId)
}

// Same wording as the editor's Databricks connection modal.
const DATABRICKS_NOT_ONBOARDED_MESSAGE =
  "The Govtech Data Platform requires onboarding before use. It looks like you're not onboarded yet. Join the #ask-cdo channel on GovTech Slack. Click the Onboarding Request button and follow the instructions. Then try again. For more information, refer to https://go.gov.sg/gdp-onboarding."

const DATABRICKS_VERIFY_FAILED_MESSAGE =
  "Plumber couldn't check your Databricks access. Try again in a few minutes."

const DATABRICKS_STEP_CHANGED_MESSAGE =
  'This step changed while Plumber was checking your Databricks access. Try again.'

// A cold token cache waits on Databricks OAuth and SQL with no timeout of their own.
const DATABRICKS_VERIFY_TIMEOUT_MS = 20_000

// The AI builder must not bind a Databricks connection whose schema does not exist yet.
async function isDatabricksConnectionVerified(
  user: User,
  stepId: string,
  connectionId: string,
): Promise<boolean> {
  const step = await Step.query().findById(stepId).throwIfNotFound()
  const connection = await Connection.query()
    .findById(connectionId)
    .throwIfNotFound()
  const flow = await Flow.query().findById(step.flowId).throwIfNotFound()
  const app = apps[DATABRICKS_APP_KEY]
  const $ = await globalVariable({ connection, app, flow, user })
  const { isStillVerified } = await verifyConnection({
    app,
    $,
    connection,
    connectionId,
    flowId: flow.id,
  })
  return isStillVerified
}

export async function updateStepParametersService({
  user,
  pipeId,
  stepId,
  parameters,
  connectionId,
  traceId,
}: UpdateStepParametersInput): Promise<McpUpdateStepParametersResult> {
  const { step, rawApp } = await Step.transaction(async (trx) => {
    const accessible = await user
      .withAccessibleSteps({ requiredRole: 'editor', trx })
      .findOne({
        'steps.id': stepId,
        'steps.flow_id': pipeId,
      })

    if (!accessible) {
      throw new Error('Step not found')
    }

    // Re-fetch with a row lock to serialise concurrent tool calls for the same
    // step. forUpdate() cannot be used on the withAccessibleSteps query
    // directly because it has a LEFT JOIN, which PostgreSQL prohibits locking.
    const step = await Step.query(trx).forUpdate().findById(stepId)
    if (!step) {
      throw new Error('Step cannot be updated')
    }
    if (!step.appKey || !step.key) {
      throw new Error('No such trigger or action')
    }

    const lookup = lookupStepDefinition(step.appKey, step.key, step.type)

    if (lookup.kind === 'unknown') {
      throw new Error('No such trigger or action')
    }

    if (lookup.kind === 'hidden') {
      throw new Error(
        `${
          step.type === 'trigger' ? 'Trigger' : 'Action'
        } can only be updated by system`,
      )
    }

    const { definition } = lookup
    const rawApp = apps[step.appKey]

    // Silently drop any keys not in this action/trigger's declared argument schema
    const allowedKeys = new Set((definition.arguments ?? []).map((f) => f.key))
    const filteredParameters = Object.fromEntries(
      Object.entries(parameters).filter(([k]) => allowedKeys.has(k)),
    ) as IJSONObject

    let patchedParameters = filteredParameters
    let version = step.version

    const transformer = rawApp?.stepTransformer
    if (transformer) {
      patchedParameters = transformer.transformStepParameters(
        step.key,
        filteredParameters,
        version,
      ) as IJSONObject
      version = transformer.getLatestStepVersion(step.key)
    }

    // Merge so repeated tool calls (one param at a time) accumulate rather than overwrite.
    const mergedParameters = {
      ...(step.parameters ?? {}),
      ...patchedParameters,
    } as IJSONObject

    if (step.type === 'action') {
      const action = definition as IRawAction
      action.validateStepParameters?.(mergedParameters)
    }

    try {
      await assertStepTileAccess({
        userId: user.id,
        appKey: step.appKey,
        parameters: mergedParameters,
        trx,
      })
    } catch (error) {
      if (error instanceof ForbiddenError) {
        throw new UserFacingError(
          'You do not have permission to use this Tile in the step',
        )
      }
      throw error
    }

    if (connectionId !== undefined) {
      // Scoped to this pipe, not "any connection the user can see": a
      // collaborator's broader accessible-connections set spans every flow
      // they touch, which would let them attach another flow's connection here.
      const connection = await Connection.query(trx)
        .findById(connectionId)
        .where(function () {
          this.where('connections.user_id', user.id).orWhereExists(
            FlowConnections.query(trx)
              .whereColumn('flow_connections.connection_id', 'connections.id')
              .where('flow_connections.flow_id', pipeId),
          )
        })

      if (!connection) {
        throw new Error('Connection not found')
      }

      if (connection.key !== step.appKey) {
        throw new Error(
          `Connection app '${connection.key}' does not match step app '${step.appKey}'`,
        )
      }
    }

    // Write parameters without connectionId; connectionId is set only after registration succeeds
    const updatedStep = await Step.query(trx).patchAndFetchById(stepId, {
      parameters: mergedParameters,
      version,
      status: 'incomplete',
      updatedBy: user.id,
      ...(traceId && {
        config: appendStepAiBuilderEvent(
          step.config,
          { traceId, tool: 'update_step_parameters' },
          { skipIfRecorded: true },
        ),
      }),
    })

    return { step: updatedStep, rawApp }
  })

  const result: McpUpdateStepParametersResult = { step }

  if (connectionId !== undefined) {
    const registrationType = rawApp?.auth?.connectionRegistrationType

    if (registrationType === 'per-step') {
      try {
        const verification = await verifyConnectionRegistrationService(
          user,
          stepId,
          connectionId,
        )

        if (verification.status === 'VERIFIED') {
          await Step.query()
            .patchAndFetchById(stepId, { connectionId })
            .throwIfNotFound()
          result.step.connectionId = connectionId
          result.connectionRegistered = true
        } else if (verification.status === 'UNREGISTERED') {
          await registerConnectionService(user, stepId, connectionId)
          result.step.connectionId = connectionId
          result.connectionRegistered = true
        } else {
          result.connectionConflict = true
          result.connectionConflictMessage = verification.message
          try {
            const schema = await fetchFormSchemaForStep(
              user,
              stepId,
              connectionId,
            )
            result.formFields = schema.form.form_fields.map((f) => ({
              id: f._id,
              title: f.title,
              fieldType: f.fieldType,
            }))
          } catch {
            // formFields is best-effort
          }
        }
      } catch (err) {
        result.connectionError =
          err instanceof Error ? err.message : String(err)
        try {
          const schema = await fetchFormSchemaForStep(
            user,
            stepId,
            connectionId,
          )
          result.formFields = schema.form.form_fields.map((f) => ({
            id: f._id,
            title: f.title,
            fieldType: f.fieldType,
          }))
        } catch {
          // best-effort
        }
      }
    } else if (registrationType === 'global') {
      try {
        const verification = await verifyConnectionRegistrationService(
          user,
          stepId,
          connectionId,
        )
        if (verification.status !== 'VERIFIED') {
          await registerConnectionService(user, stepId, connectionId)
        } else {
          await Step.query()
            .patchAndFetchById(stepId, { connectionId })
            .throwIfNotFound()
        }
        result.step.connectionId = connectionId
        result.connectionRegistered = true
      } catch (err) {
        result.connectionError =
          err instanceof Error ? err.message : String(err)
      }
    } else if (rawApp?.key === DATABRICKS_APP_KEY) {
      let verified: boolean | null
      try {
        verified = await withTimeout(
          isDatabricksConnectionVerified(user, stepId, connectionId),
          DATABRICKS_VERIFY_TIMEOUT_MS,
        )
      } catch (err) {
        logger.error('AI builder could not verify a Databricks connection', {
          event: 'ai-builder-databricks-verify-error',
          errorMessage: err instanceof Error ? err.message : String(err),
          stepId,
          connectionId,
        })
        verified = null
      }

      // The write stays outside the try so a published-pipe rejection keeps its own error.
      if (verified === null) {
        result.connectionError = DATABRICKS_VERIFY_FAILED_MESSAGE
      } else if (!verified) {
        result.connectionError = DATABRICKS_NOT_ONBOARDED_MESSAGE
      } else {
        // The step lock ends before the check, so the editor may have changed the step's app meanwhile.
        const patchedCount = await Step.query().patch({ connectionId }).where({
          'steps.id': stepId,
          'steps.app_key': DATABRICKS_APP_KEY,
          'steps.key': step.key,
        })
        if (patchedCount === 0) {
          result.connectionError = DATABRICKS_STEP_CHANGED_MESSAGE
        } else {
          result.step.connectionId = connectionId
        }
      }
    } else {
      await Step.query()
        .patchAndFetchById(stepId, { connectionId })
        .throwIfNotFound()
      result.step.connectionId = connectionId
    }
  }

  return result
}
