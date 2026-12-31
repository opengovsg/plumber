import type { IJSONObject, IRawAction } from '@plumber/types'
import { NotFoundError } from 'objection'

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
import Step from '@/models/step'
import type User from '@/models/user'
import { loadAccessibleStep } from '@/services/access'
import { getConnection } from '@/services/connection'
import { lockStepAndPipe } from '@/services/pipe-lock'
import { lookupStepDefinition } from '@/services/step-definition'
import { prepareStepParameters } from '@/services/step-parameters'

import { filterStepParameters } from './filter-step-parameters'
import { redactStepParameters } from './get-flow'
import {
  cutLongParameterText,
  parametersHoldingCutText,
  sendsBackProjectedValue,
} from './model-parameters'
import { assignStepConnection, markPipeEdited } from './pipe-edits'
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

    // Re-fetch with row locks to serialise concurrent tool calls and editor
    // saves. PostgreSQL rejects FOR UPDATE on loadAccessibleStep's LEFT JOIN.
    const { step } = await lockStepAndPipe({
      stepId,
      pipeId: accessible.flowId,
      trx,
    }).catch((error: unknown) => {
      if (error instanceof NotFoundError) {
        throw new Error('Step cannot be updated')
      }

      throw error
    })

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

    const cutParameters = parametersHoldingCutText(
      filteredParameters as IJSONObject,
      step.parameters,
    )

    if (cutParameters.length > 0) {
      throw new UserFacingError(
        `${cutParameters.join(', ')} is too long to edit here. Ask the user to change it in the pipe editor.`,
      )
    }

    // Saving a placeholder from get_flow would overwrite the stored value it stands for.
    if (
      sendsBackProjectedValue(
        filteredParameters,
        cutLongParameterText(redactStepParameters(step.parameters)),
        step.parameters,
      )
    ) {
      throw new UserFacingError(
        'A parameter still holds a [REDACTED] or cut value from get_flow. Send the full value, or leave that parameter out.',
      )
    }

    const { parameters: patchedParameters, version } = prepareStepParameters({
      appKey: step.appKey,
      key: step.key,
      parameters: filteredParameters,
      version: step.version,
    })

    // Merge so repeated tool calls (one param at a time) accumulate rather than overwrite.
    const mergedParameters = {
      ...step.parameters,
      ...patchedParameters,
    } as IJSONObject

    if (step.type === 'action') {
      const action = definition as IRawAction
      action.validateStepParameters?.(mergedParameters, step.parameters)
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
      // Matches GraphQL updateStep: only owners may attach their own connections.
      const connection = await getConnection({
        user,
        connectionId,
        flowId: pipeId,
        includeOwnConnections: accessible.flow.role === 'owner',
        trx,
      }).catch((error) => {
        if (error instanceof NotFoundError) {
          throw new Error('Connection not found')
        }

        throw error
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

    await markPipeEdited({ user, pipeId, trx })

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
          await assignStepConnection({ user, pipeId, stepId, connectionId })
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
          await assignStepConnection({ user, pipeId, stepId, connectionId })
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
      await assignStepConnection({ user, pipeId, stepId, connectionId })
      result.step.connectionId = connectionId
    }
  }

  // Mirrors updateStep, so the owner's file choices stay usable on a shared pipe.
  if (role === 'owner' && result.step.connectionId) {
    await addFlowConnection({ step: result.step, addedBy: user.id })
  }

  return result
}
