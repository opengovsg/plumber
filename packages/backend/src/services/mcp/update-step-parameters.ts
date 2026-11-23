import type { IJSONObject, IRawAction } from '@plumber/types'

import apps from '@/apps'
import { parseFormIdFormat } from '@/apps/formsg/auth/verify-credentials'
import type { FormSchema } from '@/apps/formsg/common/types'
import { fetchFormSchema } from '@/apps/formsg/triggers/new-submission/fetch-form-schema'
import { logSendModeChange } from '@/apps/postman/common/log-send-mode-change'
import { ForbiddenError } from '@/errors/graphql-errors'
import { UserFacingError } from '@/errors/user-facing-error'
import { addFlowConnection } from '@/helpers/add-flow-connection'
import { assertStepTileAccess } from '@/helpers/assert-step-tile-access'
import globalVariable from '@/helpers/global-variable'
import { isConnectionFieldSharedWithFlow } from '@/helpers/shared-connection-field'
import Connection from '@/models/connection'
import Flow from '@/models/flow'
import FlowConnections from '@/models/flow-connections'
import Step from '@/models/step'
import type User from '@/models/user'
import { loadAccessibleStep } from '@/services/access'
import { lookupStepDefinition } from '@/services/step-definition'

import { filterStepParameters } from './filter-step-parameters'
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

const fetchFormSchemaForStep = async (
  user: User,
  stepId: string,
  connectionId: string,
): Promise<FormSchema> => {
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

export const updateStepParametersService = async ({
  user,
  pipeId,
  stepId,
  parameters,
  connectionId,
  traceId,
}: UpdateStepParametersInput): Promise<McpUpdateStepParametersResult> => {
  const saved = await Step.transaction(async (trx) => {
    const accessible = await loadAccessibleStep({
      user,
      stepId,
      flowId: pipeId,
      role: 'editor',
      trx,
    })

    if (!accessible) {
      throw new Error('Step not found')
    }

    // IMPORTANT: Lock the flow before the step row. The Step hooks lock the
    // flow on every step write, so the reverse order can deadlock.
    await Flow.query(trx).findById(pipeId).forUpdate()

    // Re-fetch with a row lock to serialise concurrent tool calls for the same
    // step. PostgreSQL rejects FOR UPDATE on loadAccessibleStep's LEFT JOIN.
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

    const filteredParameters = filterStepParameters(
      definition.arguments,
      parameters,
    )

    let patchedParameters = filteredParameters
    let { version } = step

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
      ...step.parameters,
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
        .where(function connection() {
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

    if (
      accessible.flow.role !== 'owner' &&
      !(await isConnectionFieldSharedWithFlow({
        flowId: pipeId,
        appKey: step.appKey,
        connectionId: connectionId ?? step.connectionId,
        parameters: mergedParameters,
        trx,
      }))
    ) {
      throw new UserFacingError('Selected file is not shared with this pipe')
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

    return {
      step: updatedStep,
      previousStep: step,
      rawApp,
      role: accessible.flow.role,
    }
  })
  const { step, previousStep, rawApp, role } = saved

  // Not awaited, so analytics never delays the tool call.
  void logSendModeChange({
    previous: previousStep,
    updated: step,
    source: 'ai_builder',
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
          await Step.transaction(async (trx) =>
            Step.query(trx)
              .patchAndFetchById(stepId, { connectionId })
              .throwIfNotFound(),
          )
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
      } catch (error) {
        result.connectionError =
          error instanceof Error ? error.message : String(error)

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

        if (verification.status === 'VERIFIED') {
          await Step.transaction(async (trx) =>
            Step.query(trx)
              .patchAndFetchById(stepId, { connectionId })
              .throwIfNotFound(),
          )
        } else {
          await registerConnectionService(user, stepId, connectionId)
        }

        result.step.connectionId = connectionId
        result.connectionRegistered = true
      } catch (error) {
        result.connectionError =
          error instanceof Error ? error.message : String(error)
      }
    } else {
      await Step.transaction(async (trx) =>
        Step.query(trx)
          .patchAndFetchById(stepId, { connectionId })
          .throwIfNotFound(),
      )
      result.step.connectionId = connectionId
    }
  }

  // Mirrors updateStep, so the owner's file choices stay usable on a shared pipe.
  if (role === 'owner' && result.step.connectionId) {
    await addFlowConnection({ step: result.step, addedBy: user.id })
  }

  return result
}
