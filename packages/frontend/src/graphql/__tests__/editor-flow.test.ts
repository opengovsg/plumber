import { fromAny } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'
import { ZodError } from 'zod'

import { StepEnumType } from '@/graphql/__generated__/graphql'
import type { GetFlowQuery } from '@/graphql/__generated__/graphql'

import { parseEditorFlow } from '../editor-flow'

type GetFlowResult = NonNullable<GetFlowQuery['getFlow']>

type GetFlowStep = NonNullable<NonNullable<GetFlowResult['steps']>[number]>

// Mirrors a real GET_FLOW response: every selected field is present, and unset values are null.
const STEP: GetFlowStep = {
  __typename: 'Step',
  id: 'step-1',
  type: StepEnumType.Action,
  key: null,
  appKey: null,
  iconUrl: null,
  webhookUrl: null,
  status: 'incomplete',
  position: 2,
  createdAt: '1796270706000',
  flowId: 'flow-1',
  parameters: {},
  connection: null,
  config: {
    __typename: 'StepConfig',
    stepName: null,
    endStepId: null,
    templateConfig: null,
    approval: null,
  },
}

const FLOW: GetFlowResult = {
  __typename: 'Flow',
  id: 'flow-1',
  name: 'Pipe',
  active: false,
  updatedAt: '1796270706000',
  role: 'owner',
  steps: [STEP],
  config: {
    __typename: 'FlowConfig',
    errorConfig: null,
    templateConfig: null,
    attachments: null,
    aiBuilderConfig: null,
  },
  pendingTransfer: null,
  template: null,
  collaborators: [
    { __typename: 'FlowCollaborator', email: 'a@b.c', role: 'owner' },
  ],
}

describe(parseEditorFlow, () => {
  it('keeps a marker-less if-then marker as null', () => {
    const flow = parseEditorFlow({
      ...FLOW,
      steps: [{ ...STEP, appKey: 'toolbox', key: 'ifThen' }],
    })

    expect(flow.steps[0].config.endStepId).toBeNull()
  })

  it('keeps the endStepId of an if-then V2', () => {
    const flow = parseEditorFlow({
      ...FLOW,
      steps: [{ ...STEP, config: { ...STEP.config, endStepId: 'step-9' } }],
    })

    expect(flow.steps[0].config.endStepId).toBe('step-9')
  })

  it('reads null step parameters as an empty object', () => {
    const flow = parseEditorFlow({
      ...FLOW,
      steps: [{ ...STEP, parameters: null }],
    })

    expect(flow.steps[0].parameters).toStrictEqual({})
  })

  it('keeps the connection generation', () => {
    const flow = parseEditorFlow({
      ...FLOW,
      steps: [
        {
          ...STEP,
          connection: {
            __typename: 'Connection',
            id: 'connection-1',
            verified: true,
            generation: 'new',
            createdAt: null,
            formattedData: null,
            environment: null,
          },
        },
      ],
    })

    expect(flow.steps[0].connection?.generation).toBe('new')
  })

  it('drops __typename', () => {
    const flow = parseEditorFlow(FLOW)

    expect(flow).not.toHaveProperty('__typename')
    expect(flow.steps[0]).not.toHaveProperty('__typename')
  })

  it('rejects a step without an id', () => {
    expect(() =>
      parseEditorFlow(fromAny({ ...FLOW, steps: [{ ...STEP, id: null }] })),
    ).toThrow(ZodError)
  })

  it('rejects an approval branch other than reject', () => {
    expect(() =>
      parseEditorFlow(
        fromAny({
          ...FLOW,
          steps: [
            {
              ...STEP,
              config: {
                ...STEP.config,
                approval: { branch: 'approve', stepId: 'step-0' },
              },
            },
          ],
        }),
      ),
    ).toThrow(ZodError)
  })
})
