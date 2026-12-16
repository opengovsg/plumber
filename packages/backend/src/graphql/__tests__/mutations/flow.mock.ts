import { randomUUID } from 'node:crypto'

import type { IFlowConfig, IJSONObject, IStepConfig } from '@plumber/types'

import Flow from '@/models/flow'
import FlowCollaborator from '@/models/flow-collaborators'
import Step from '@/models/step'
import User from '@/models/user'
import type Context from '@/types/express/context'

export const generateMockFlow = async (
  context: Context,
  id: string,
  config?: IFlowConfig,
) =>
  await Flow.query().insertAndFetch({
    id,
    name: 'Test Flow',
    userId: context.currentUser.id,
    config: config ?? {},
  })

export const generateMockStep = async (
  context: Context,
  key:
    | 'delayFor'
    | 'everyHour'
    | 'getCellValues'
    | 'NULL'
    | 'findMessage'
    | 'ifThen'
    | 'everyDay'
    | 'getTableRow'
    | 'createTableRow'
    | 'sendTransactionalEmail'
    | 'onlyContinueIf'
    | 'createTileRow'
    | 'dateTime'
    | 'httpRequest'
    | 'everyMonth'
    | 'createLetter'
    | 'updateSingleRow'
    | 'catchRawWebhook'
    | 'newSubmission'
    | 'findSingleRow'
    | 'performCalculation'
    | 'mrfSubmission',
  appKey:
    | null
    | 'slack'
    | 'm365-excel'
    | 'custom-api'
    | 'webhook'
    | 'delay'
    | 'lettersg'
    | 'formatter'
    | 'tiles'
    | 'scheduler'
    | 'postman'
    | 'formsg'
    | 'calculator'
    | 'toolbox',
  type: 'action' | 'trigger',
  flowId: string,
  position: number,
  parameters?: IJSONObject,
  config?: IStepConfig,
) =>
  await Step.query().insert({
    key,
    appKey: appKey ?? undefined,
    type,
    flowId,
    position,
    parameters: parameters ?? {},
    config: config ?? {},
  })

export const generateMockUser = async (
  type: 'owner' | 'editor' | 'viewer' | 'nonCollaborator',
): Promise<User> =>
  await User.query().insert({
    id: randomUUID(),
    email: `${type}@plumber.gov.sg`,
  })

export const generateMockCollaborator = async (
  flowId: string,
  userId: string,
  updatedBy: string,
  type: 'editor' | 'viewer',
): Promise<FlowCollaborator> =>
  await FlowCollaborator.query().insert({
    flowId,
    userId,
    role: type,
    updatedBy,
  })
