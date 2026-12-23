import type {
  IActionItem,
  IApp,
  IGlobalVariable,
  IJSONObject,
  IRequest,
  ITriggerItem,
} from '@plumber/types'
import { isEqual } from 'lodash'

import appConfig from '@/config/app'
import EarlyExitError from '@/errors/early-exit'
import StepError from '@/errors/step'
import { UserFacingError } from '@/errors/user-facing-error'
import type Connection from '@/models/connection'
import type Execution from '@/models/execution'
import type Flow from '@/models/flow'
import type Step from '@/models/step'
import type User from '@/models/user'

import createHttpClient from './http-client'
import logger from './logger'
import { retryOnTransientDbError } from './retry-on-transient-db-error'

const FOREIGN_CONNECTION_NAME =
  "This step's connection belongs to a different app."

const FOREIGN_CONNECTION_SOLUTION = 'Choose a connection for this app.'

interface GlobalVariableOptions {
  connection?: Connection
  app: IApp
  flow?: Flow
  step?: Step
  execution?: Execution
  testRun?: boolean
  request?: IRequest
  user?: User // only required in GraphQL context
  loggedInUser?: User
  metadata?: IJSONObject
}

const globalVariable = async (
  options: GlobalVariableOptions,
): Promise<IGlobalVariable> => {
  const {
    connection,
    app,
    flow,
    step,
    execution,
    request,
    testRun = false,
    user,
    loggedInUser,
    metadata,
  } = options

  // IMPORTANT: system-added apps read tenant data from $.auth.data (e.g. the
  // Databricks schema), so a foreign connection would act on another tenant.
  if (
    connection &&
    app.auth?.connectionType === 'system-added' &&
    connection.key !== app.key
  ) {
    logger.error('System-added app received a connection from another app', {
      event: 'system-added-connection-mismatch',
      appKey: app.key,
      connectionKey: connection.key,
      connectionId: connection.id,
      connectionUserId: connection.userId,
      stepId: step?.id,
      flowId: flow?.id,
      executionId: execution?.id,
      userId: loggedInUser?.id ?? user?.id,
    })

    // Test runs surface this error in the editor or MCP, where a StepError's
    // JSON message is unreadable.
    if (execution && !testRun) {
      throw new StepError({
        name: FOREIGN_CONNECTION_NAME,
        solution: FOREIGN_CONNECTION_SOLUTION,
        kind: 'internal',
      })
    }

    throw new UserFacingError(
      `${FOREIGN_CONNECTION_NAME} ${FOREIGN_CONNECTION_SOLUTION}`,
    )
  }

  const nextStep = await retryOnTransientDbError(
    async () => await step?.getNextStep(),
    {
      context: { flowId: flow?.id, stepId: step?.id },
    },
  )

  // http is attached below via mutation, since createHttpClient captures $ by
  // reference for its (deferred, async) interceptors, and $ can't reference
  // itself from within its own literal.
  const $ = {
    auth: {
      set: async (args: IJSONObject): Promise<null> => {
        const updatedAuthData = {
          ...$.auth.data,
          ...args,
        }

        // Skip the DB write when nothing changed. isStillVerified often calls
        // set with the same screen name or tokens. A no-op patch still bumps
        // connection.updatedAt.
        if (connection && !isEqual(updatedAuthData, $.auth.data)) {
          await connection.$query().patchAndFetch({
            formattedData: updatedAuthData,
          })
        }

        $.auth.data = updatedAuthData

        return null
      },
      data: connection?.formattedData,
      connectionId: connection?.id,
    },
    app,
    flow: {
      id: flow?.id,
      name: flow?.name,
      userId: flow?.userId,
      hasFileProcessingActions:
        (await retryOnTransientDbError(
          async () => await flow?.containsFileProcessingActions(),
          { context: { flowId: flow?.id } },
        )) ?? false,
      isActive: flow?.active ?? false,
    },
    step: {
      id: step?.id,
      appKey: step?.appKey,
      key: step?.key,
      position: step?.position,
      parameters: step?.parameters || {},
      version: step?.version,
    },
    nextStep: {
      id: nextStep?.id,
      appKey: nextStep?.appKey,
      parameters: nextStep?.parameters || {},
    },
    execution: {
      id: execution?.id,
      testRun,
      // pg returns timestamptz as a Date, despite the model's string type.
      createdAt: execution?.createdAt
        ? new Date(execution.createdAt).toISOString()
        : undefined,
    },
    /**
     * This function is mainly used in testRuns for triggers
     * specify sameExection as true, if you want to get the last execution step of the SAME execution
     * (e.g. for retries that require the context from the last execution step)
     *
     * For-each case: add the iteration number to get the correct execution step for steps in the for-each
     */
    getLastExecutionStep: async (
      options: Parameters<IGlobalVariable['getLastExecutionStep']>[0],
    ) => {
      if (options?.sameExecution && !execution?.id) {
        throw new Error('Execution ID is required to get last execution step')
      }

      return (
        await step?.getLastExecutionStep({
          executionId: options?.sameExecution ? execution?.id : undefined,
          testRunOnly: options?.testRunOnly,
          additionalFilter: options?.additionalFilter,
          iteration: options?.iteration,
        })
      )?.toJSON()
    },
    triggerOutput: {
      data: [],
    },
    actionOutput: {
      data: {
        raw: null,
      },
    },
    pushTriggerItem: async (triggerItem: ITriggerItem) => {
      if (await isAlreadyProcessed(triggerItem.meta.internalId)) {
        // early exit as we do not want to process duplicate items in actual executions
        throw new EarlyExitError()
      }

      $.triggerOutput.data.push(triggerItem)

      if ($.execution.testRun) {
        // early exit after receiving one item as it is enough for test execution
        throw new EarlyExitError()
      }
    },
    setActionItem: (actionItem: IActionItem) => {
      $.actionOutput.data = actionItem
    },
    user: user ?? flow?.user,
    loggedInUser,
    metadata,
  } as unknown as IGlobalVariable

  if (request) {
    $.request = request
  }

  $.http = createHttpClient({
    $,
    baseURL: app.apiBaseUrl,
    beforeRequest: app.beforeRequest ?? [],
    requestErrorHandler: app.requestErrorHandler,
  })

  if (flow) {
    const webhookUrl = `${appConfig.webhookUrl}/webhooks/${flow.id}`
    $.webhookUrl = webhookUrl
  }

  if (flow && step?.isTrigger) {
    const triggerCommand = step.getTriggerCommand()

    if (triggerCommand?.type === 'webhook') {
      $.flow.setRemoteWebhookId = async (remoteWebhookId) => {
        await flow.$query().patchAndFetch({
          remoteWebhookId,
        })

        $.flow.remoteWebhookId = remoteWebhookId
      }

      $.flow.remoteWebhookId = flow.remoteWebhookId ?? undefined
    }
  }

  // Fetch and cache last internal ids for isAlreadyProcessed
  let lastInternalIds: (string | null | undefined)[] | undefined

  const isAlreadyProcessed = async (internalId: string): Promise<boolean> => {
    if (testRun || (flow && step?.isAction)) {
      return false
    }

    if (!lastInternalIds) {
      lastInternalIds = await flow?.lastInternalIds(500)
    }

    return lastInternalIds?.includes(internalId) ?? false
  }

  return $
}

export default globalVariable
