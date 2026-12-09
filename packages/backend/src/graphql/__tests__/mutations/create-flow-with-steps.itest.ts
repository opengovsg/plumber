import type { IJSONObject } from '@plumber/types'
import type { Request, Response } from 'express'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { MAX_EMAIL_ATTACHMENT_COUNT } from '@/apps/postman/common/constants'
import { BadUserInputError } from '@/errors/graphql-errors'
import { StepEnumType } from '@/graphql/__generated__/types.generated'
import createFlowWithSteps from '@/graphql/mutations/ai/create-flow-with-steps'
import * as launchDarkly from '@/helpers/launch-darkly'
import Flow from '@/models/flow'
import Step from '@/models/step'
import User from '@/models/user'
import Context from '@/types/express/context'

const getAllLdFlags = vi.fn()
const getRestrictedAppKeys = vi.fn()

describe('createFlowWithSteps mutation integration tests', () => {
  let testUser: User
  let context: Context

  beforeEach(async () => {
    vi.spyOn(launchDarkly, 'getAllLdFlags').mockImplementation(
      getAllLdFlags as never,
    )
    vi.spyOn(launchDarkly, 'getRestrictedAppKeys').mockImplementation(
      getRestrictedAppKeys as never,
    )

    // Clean up database before each test
    await Step.query().delete()
    await Flow.query().delete()

    getAllLdFlags.mockResolvedValue({
      'ai-builder': {
        enabled: true,
        config: {
          version: 'production',
        },
      },
    })

    testUser = (await User.query().findOne({ email: 'tester@open.gov.sg' }))!
    context = {
      req: null as unknown as Request,
      currentUser: testUser,
      res: null as unknown as Response,
      isAdminOperation: false,
    }
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe('happy flow', () => {
    it('should create a flow with steps successfully', async () => {
      const params = {
        input: {
          flowName: 'My Test Flow',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'scheduler',
              key: 'everyHour',
              position: 1,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'postman',
              key: 'sendTransactionalEmail',
              position: 2,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'slack',
              key: 'sendMessageToChannel',
              position: 3,
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      const result = await createFlowWithSteps({}, params, context)

      // Verify steps were created and inserted correctly
      const steps = await Step.query()
        .where('flow_id', result!.id!)
        .orderBy('position', 'asc')

      // Verify flow was created
      expect(result).toBeDefined()
      expect(result!.name).toBe('My Test Flow')
      expect(result!.config).toEqual({
        aiBuilderConfig: {
          traceId: '123',
          suggested: [
            {
              position: 1,
              appKey: 'scheduler',
              key: 'everyHour',
              stepId: steps[0].id,
            },
            {
              position: 2,
              appKey: 'postman',
              key: 'sendTransactionalEmail',
              stepId: steps[1].id,
            },
            {
              position: 3,
              appKey: 'slack',
              key: 'sendMessageToChannel',
              stepId: steps[2].id,
            },
          ],
        },
      })
      expect(result!.userId).toBe(testUser.id)

      expect(steps).toHaveLength(3)

      expect(steps[0]?.type).toBe('trigger')
      expect(steps[0].appKey).toBe('scheduler')
      expect(steps[0].key).toBe('everyHour')
      expect(steps[0].position).toBe(1)
      expect(steps[0].config).toEqual({
        aiBuilderConfig: [
          {
            traceId: '123',
            tool: 'create_pipe',
          },
        ],
      })

      expect(steps[1].type).toBe('action')
      expect(steps[1].appKey).toBe('postman')
      expect(steps[1].key).toBe('sendTransactionalEmail')
      expect(steps[1].position).toBe(2)
      expect(steps[1].config).toEqual({
        aiBuilderConfig: [
          {
            traceId: '123',
            tool: 'create_pipe',
          },
        ],
      })

      expect(steps[2].type).toBe('action')
      expect(steps[2].appKey).toBe('slack')
      expect(steps[2].key).toBe('sendMessageToChannel')
      expect(steps[2].position).toBe(3)
      expect(steps[2].config).toEqual({
        aiBuilderConfig: [
          {
            traceId: '123',
            tool: 'create_pipe',
          },
        ],
      })
    })

    it('should trim flow name and create flow', async () => {
      const params = {
        input: {
          flowName: '  Trimmed Flow Name  ',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'scheduler',
              key: 'everyHour',
              position: 1,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'postman',
              key: 'sendTransactionalEmail',
              position: 2,
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      const result = await createFlowWithSteps({}, params, context)

      expect(result!.name).toBe('Trimmed Flow Name')
    })

    it('should handle steps without config field', async () => {
      const params = {
        input: {
          flowName: 'Test Flow',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'scheduler',
              key: 'everyHour',
              position: 1,
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'postman',
              key: 'sendTransactionalEmail',
              position: 2,
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      const result = await createFlowWithSteps({}, params, context)
      const steps = await Step.query()
        .where('flow_id', result!.id!)
        .orderBy('position', 'asc')

      expect(steps[0].config).toEqual({
        aiBuilderConfig: [
          {
            traceId: '123',
            tool: 'create_pipe',
          },
        ],
      })
      expect(steps[1].config).toEqual({
        aiBuilderConfig: [
          {
            traceId: '123',
            tool: 'create_pipe',
          },
        ],
      })
    })

    it('should allow single trigger with multiple actions', async () => {
      const params = {
        input: {
          flowName: 'Test Flow',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'scheduler',
              key: 'everyHour',
              position: 1,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'postman',
              key: 'sendTransactionalEmail',
              position: 2,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'slack',
              key: 'sendMessageToChannel',
              position: 3,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'delay',
              key: 'delayFor',
              position: 4,
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      const result = await createFlowWithSteps({}, params, context)
      const steps = await Step.query()
        .where('flow_id', result!.id!)
        .orderBy('position', 'asc')

      expect(steps).toHaveLength(4)
      expect(steps[0]?.type).toBe('trigger')
      expect(steps[1]?.type).toBe('action')
      expect(steps[2]?.type).toBe('action')
      expect(steps[3]?.type).toBe('action')
    })
  })

  describe('step parameters', () => {
    const emailStep = (parameters: IJSONObject) => ({
      input: {
        flowName: 'Email Flow',
        steps: [
          {
            type: 'trigger' as StepEnumType,
            appKey: 'scheduler',
            key: 'everyHour',
            position: 1,
          },
          {
            type: 'action' as StepEnumType,
            appKey: 'postman',
            key: 'sendTransactionalEmail',
            position: 2,
            parameters,
          },
        ],
        aiBuilderConfig: { traceId: '123' },
      },
    })

    it('saves a null attachment field as an empty list', async () => {
      const result = await createFlowWithSteps(
        {},
        emailStep({ subject: 'hi', attachments: null }),
        context,
      )
      const steps = await Step.query()
        .where('flow_id', result!.id!)
        .orderBy('position', 'asc')

      expect(steps[1].parameters).toMatchObject({
        subject: 'hi',
        attachments: [],
      })
    })

    it('rejects more attachments than the email step allows and saves nothing', async () => {
      const flowCountBefore = await context.currentUser
        .$relatedQuery('flows')
        .resultSize()

      await expect(
        createFlowWithSteps(
          {},
          emailStep({
            attachments: Array(MAX_EMAIL_ATTACHMENT_COUNT + 1).fill(
              's3:b:1/a.pdf',
            ),
          }),
          context,
        ),
      ).rejects.toThrow(BadUserInputError)
      expect(
        await context.currentUser.$relatedQuery('flows').resultSize(),
      ).toBe(flowCountBefore)
    })
  })

  describe('validation errors', () => {
    it('should throw error when flow name is empty', async () => {
      const params = {
        input: {
          flowName: '   ',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'scheduler',
              key: 'everyHour',
              position: 1,
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      await expect(createFlowWithSteps({}, params, context)).rejects.toThrow(
        'Pipe name needs to have at least 1 character.',
      )

      // Verify no flow was created
      const flows = await Flow.query()
      expect(flows).toHaveLength(0)
    })

    it('should throw error when flow name is empty string', async () => {
      const params = {
        input: {
          flowName: '',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'scheduler',
              key: 'everyHour',
              position: 1,
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      await expect(createFlowWithSteps({}, params, context)).rejects.toThrow(
        'Pipe name needs to have at least 1 character.',
      )

      // Verify no flow was created
      const flows = await Flow.query()
      expect(flows).toHaveLength(0)
    })

    it('should throw when there are no action steps', async () => {
      const params = {
        input: {
          flowName: 'Test Flow',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'scheduler',
              key: 'everyHour',
              position: 1,
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      await expect(createFlowWithSteps({}, params, context)).rejects.toThrow(
        'Pipe contains invalid action steps',
      )

      // Verify no flow was created
      const flows = await Flow.query()
      expect(flows).toHaveLength(0)
    })
  })

  describe('non-contiguous steps', () => {
    it('should throw error when steps have gaps in positions', async () => {
      const params = {
        input: {
          flowName: 'Test Flow',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'scheduler',
              key: 'everyHour',
              position: 1,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'gmail',
              key: 'send-email',
              position: 3, // Gap: missing position 2
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      await expect(createFlowWithSteps({}, params, context)).rejects.toThrow(
        'Must be contiguous steps!',
      )

      // Verify no flow was created due to transaction rollback
      const flows = await Flow.query()
      expect(flows).toHaveLength(0)
    })

    it('should throw error when steps are out of order', async () => {
      const params = {
        input: {
          flowName: 'Test Flow',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'scheduler',
              key: 'everyHour',
              position: 1,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'slack',
              key: 'send-message',
              position: 3,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'gmail',
              key: 'send-email',
              position: 2, // Out of order
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      await expect(createFlowWithSteps({}, params, context)).rejects.toThrow(
        'Must be contiguous steps!',
      )

      // Verify no flow was created due to transaction rollback
      const flows = await Flow.query()
      expect(flows).toHaveLength(0)
    })

    it('should throw error when first step does not start at position 1', async () => {
      const params = {
        input: {
          flowName: 'Test Flow',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'scheduler',
              key: 'every-hour',
              position: 2, // Should start at 1
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'gmail',
              key: 'send-email',
              position: 3,
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      await expect(createFlowWithSteps({}, params, context)).rejects.toThrow(
        'Must be contiguous steps!',
      )

      // Verify no flow was created due to transaction rollback
      const flows = await Flow.query()
      expect(flows).toHaveLength(0)
    })
  })

  describe('trigger validation', () => {
    it('should throw error when pipe does not start with a trigger', async () => {
      const params = {
        input: {
          flowName: 'Test Flow',
          steps: [
            {
              type: 'action' as StepEnumType, // Should be trigger
              appKey: 'gmail',
              key: 'send-email',
              position: 1,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'slack',
              key: 'send-message',
              position: 2,
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      await expect(createFlowWithSteps({}, params, context)).rejects.toThrow(
        'Pipe must always start with a trigger',
      )

      // Verify no flow was created due to transaction rollback
      const flows = await Flow.query()
      expect(flows).toHaveLength(0)
    })

    it('should throw error when first position step is missing', async () => {
      const params = {
        input: {
          flowName: 'Test Flow',
          steps: [
            {
              type: 'action' as StepEnumType,
              appKey: 'gmail',
              key: 'send-email',
              position: 2,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'slack',
              key: 'send-message',
              position: 3,
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      await expect(createFlowWithSteps({}, params, context)).rejects.toThrow(
        'Must be contiguous steps!',
      )

      // Verify no flow was created due to transaction rollback
      const flows = await Flow.query()
      expect(flows).toHaveLength(0)
    })

    it('should throw error when trigger is an invalid trigger app', async () => {
      const params = {
        input: {
          flowName: 'Test Flow',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'postman',
              key: 'sendTransactionalEmail',
              position: 1,
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      await expect(createFlowWithSteps({}, params, context)).rejects.toThrow(
        'Pipe must always start with a trigger',
      )

      // Verify no flow was created due to transaction rollback
      const flows = await Flow.query()
      expect(flows).toHaveLength(0)
    })
  })

  it('should throw error when pipe contains more than one trigger', async () => {
    const params = {
      input: {
        flowName: 'Test Flow',
        steps: [
          {
            type: 'trigger' as StepEnumType,
            appKey: 'scheduler',
            key: 'everyHour',
            position: 1,
            config: {},
          },
          {
            type: 'action' as StepEnumType,
            appKey: 'webhook',
            key: 'catch-hook',
            position: 2,
            config: {},
          },
          {
            type: 'trigger' as StepEnumType, // Second trigger - not allowed
            appKey: 'gmail',
            key: 'send-email',
            position: 3,
            config: {},
          },
        ],
        aiBuilderConfig: {
          traceId: '123',
        },
      },
    }

    await expect(createFlowWithSteps({}, params, context)).rejects.toThrow(
      'Pipe contains invalid action steps',
    )

    // Verify no flow was created due to transaction rollback
    const flows = await Flow.query()
    expect(flows).toHaveLength(0)
  })

  describe('if-then step validation', () => {
    it('should successfully create flow with valid if-then steps', async () => {
      const params = {
        input: {
          flowName: 'Test Flow with If-Then',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'scheduler',
              key: 'everyHour',
              position: 1,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'toolbox',
              key: 'ifThen',
              position: 2,
              config: {},
              parameters: {
                depth: 0,
                branchName: 'If',
              },
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'postman',
              key: 'sendTransactionalEmail',
              position: 3,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'toolbox',
              key: 'ifThen',
              position: 4,
              config: {},
              parameters: {
                depth: 0,
                branchName: 'Else',
              },
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'slack',
              key: 'sendMessageToChannel',
              position: 5,
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      const result = await createFlowWithSteps({}, params, context)

      expect(result).toBeDefined()
      expect(result!.name).toBe('Test Flow with If-Then')

      const steps = await Step.query()
        .where('flow_id', result!.id!)
        .orderBy('position', 'asc')

      expect(steps).toHaveLength(5)
      expect(steps[1].key).toBe('ifThen')
      expect(steps[1].parameters).toEqual({ depth: 0, branchName: 'If' })
      expect(steps[3].key).toBe('ifThen')
      expect(steps[3].parameters).toEqual({ depth: 0, branchName: 'Else' })
    })

    it('should not throw error when if-then step is missing depth parameter', async () => {
      const params = {
        input: {
          flowName: 'Test Flow',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'scheduler',
              key: 'everyHour',
              position: 1,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'toolbox',
              key: 'ifThen',
              position: 2,
              config: {},
              parameters: {
                branchName: 'If',
                // missing depth
              },
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'postman',
              key: 'sendTransactionalEmail',
              position: 3,
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      const result = await createFlowWithSteps({}, params, context)
      expect(result).toBeDefined()

      const steps = await Step.query()
        .where('flow_id', result!.id!)
        .orderBy('position', 'asc')
      expect(steps[1].parameters).toEqual({ depth: 0, branchName: 'If' })
    })

    it('should not throw error when if-then step is missing branchName parameter', async () => {
      const params = {
        input: {
          flowName: 'Test Flow',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'scheduler',
              key: 'everyHour',
              position: 1,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'toolbox',
              key: 'ifThen',
              position: 2,
              config: {},
              parameters: {
                depth: 0,
                // missing branchName
              },
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'postman',
              key: 'sendTransactionalEmail',
              position: 3,
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      const result = await createFlowWithSteps({}, params, context)
      expect(result).toBeDefined()

      const steps = await Step.query()
        .where('flow_id', result!.id!)
        .orderBy('position', 'asc')
      expect(steps[1].parameters).toEqual({ depth: 0, branchName: 'Branch' })
    })

    it('should throw error when if-then is the last step', async () => {
      const params = {
        input: {
          flowName: 'Test Flow',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'scheduler',
              key: 'everyHour',
              position: 1,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'toolbox',
              key: 'ifThen',
              position: 2,
              config: {},
              parameters: {
                depth: 0,
                branchName: 'If',
              },
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      await expect(createFlowWithSteps({}, params, context)).rejects.toThrow(
        'Pipe contains invalid action steps',
      )

      const flows = await Flow.query()
      expect(flows).toHaveLength(0)
    })

    it('should throw error when if-then step has no parameters', async () => {
      const params = {
        input: {
          flowName: 'Test Flow',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'scheduler',
              key: 'everyHour',
              position: 1,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'toolbox',
              key: 'ifThen',
              position: 2,
              config: {},
              // missing parameters entirely
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      await expect(createFlowWithSteps({}, params, context)).rejects.toThrow(
        'Pipe contains invalid action steps',
      )

      const flows = await Flow.query()
      expect(flows).toHaveLength(0)
    })

    it('should not throw error when if-then step has empty parameters object', async () => {
      const params = {
        input: {
          flowName: 'Test Flow',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'scheduler',
              key: 'everyHour',
              position: 1,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'toolbox',
              key: 'ifThen',
              position: 2,
              config: {},
              parameters: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'slack',
              key: 'sendMessageToChannel',
              position: 3,
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      const result = await createFlowWithSteps({}, params, context)
      expect(result).toBeDefined()

      const steps = await Step.query()
        .where('flow_id', result!.id!)
        .orderBy('position', 'asc')
      expect(steps[1].parameters).toEqual({ depth: 0, branchName: 'Branch' })
    })
  })

  describe('restricted app keys validation', () => {
    it('should throw error when using a restricted action app key', async () => {
      getRestrictedAppKeys.mockReturnValueOnce(['aisay'])

      const params = {
        input: {
          flowName: 'Test Flow',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'scheduler',
              key: 'everyHour',
              position: 1,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'aisay',
              key: 'useGeneralisedModel',
              position: 2,
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      await expect(createFlowWithSteps({}, params, context)).rejects.toThrow(
        'Pipe contains invalid action steps',
      )
    })

    it('should throw error when using a restricted trigger app key', async () => {
      getRestrictedAppKeys.mockReturnValueOnce(['gathersg'])

      const params = {
        input: {
          flowName: 'Test Flow',
          steps: [
            {
              type: 'trigger' as StepEnumType,
              appKey: 'gathersg',
              key: 'newInstantWorkflow',
              position: 1,
              config: {},
            },
            {
              type: 'action' as StepEnumType,
              appKey: 'postman',
              key: 'sendTransactionalEmail',
              position: 2,
              config: {},
            },
          ],
          aiBuilderConfig: {
            traceId: '123',
          },
        },
      }

      await expect(createFlowWithSteps({}, params, context)).rejects.toThrow(
        'Pipe must always start with a trigger',
      )
    })
  })
})
