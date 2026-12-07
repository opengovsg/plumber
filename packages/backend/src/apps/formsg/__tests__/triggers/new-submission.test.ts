import type {
  IDataOutMetadata,
  IDataOutMetadatum,
  IExecutionStep,
  IGlobalVariable,
  IJSONObject,
} from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import apps from '@/apps'
import ExecutionStep from '@/models/execution-step'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

import { ADDRESS_LABELS } from '../../common/constants'
import type {
  FormSchema,
  ParsedMrfWorkflow,
  ParsedMrfWorkflowStep,
} from '../../common/types'
import trigger from '../../triggers/new-submission'

const PLUMBER_SUPPORT_SOLUTION =
  'This should not happen. Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.'

const pushTriggerItemMock = vi.fn<IGlobalVariable['pushTriggerItem']>()

const getLastExecutionStepMock =
  vi.fn<IGlobalVariable['getLastExecutionStep']>()

const pastSubmission = (
  fields: Pick<ExecutionStep, 'dataOut' | 'createdAt'>,
): ExecutionStep =>
  ExecutionStep.fromJson(
    { stepId: '123', status: 'success', ...fields },
    { skipValidation: true },
  )

// getDataOutMetadata reads the trigger step's stored parameters.
let stepQueries: QueryRecording

const answerStepQueries = () => {
  stepQueries = recordModelQueries(({ statement, bindings }) =>
    statement.startsWith('select steps.* from steps')
      ? { rows: [{ id: bindings[0], parameters: {} }] }
      : undefined,
  )
}

const mockFormSchema: FormSchema = {
  form: {
    responseMode: 'storage',
    publicKey: 'public_key',
    _id: 'form-id',
    title: 'form-title',
    status: 'form-status',
    form_fields: [],
    authType: 'none',
    isSubmitterIdCollectionEnabled: true,
    payments_field: undefined,
  },
}

const mocks = vi.hoisted(() => ({
  getMockData:
    vi.fn<
      (typeof import('../../triggers/new-submission/get-mock-data'))['default']
    >(),
  getFormDetailsFromGlobalVariable:
    vi.fn<
      (typeof import('../../common/webhook-settings'))['getFormDetailsFromGlobalVariable']
    >(),
  fetchFormSchema: vi.fn<
    (typeof import('../../triggers/new-submission/fetch-form-schema'))['fetchFormSchema']
  >(() => Promise.resolve(mockFormSchema)),
  removeMrfSteps:
    vi.fn<
      (typeof import('../../triggers/new-submission/remove-mrf-steps'))['removeMrfSteps']
    >(),
  createMrfSteps:
    vi.fn<
      (typeof import('../../triggers/new-submission/create-mrf-steps'))['createMrfSteps']
    >(),
  parseWorkflowData:
    vi.fn<
      (typeof import('../../triggers/new-submission/get-workflow-data'))['parseWorkflowData']
    >(),
  logError: vi.fn<(typeof import('@/helpers/logger'))['default']['error']>(),
}))

vi.mock('@/helpers/logger', () => ({
  default: {
    error: mocks.logError,
    warn: vi.fn<(typeof import('@/helpers/logger'))['default']['warn']>(),
    info: vi.fn<(typeof import('@/helpers/logger'))['default']['info']>(),
  },
}))

vi.mock('../../triggers/new-submission/get-mock-data', () => ({
  default: mocks.getMockData,
}))

vi.mock('../../triggers/new-submission/fetch-form-schema', () => ({
  fetchFormSchema: mocks.fetchFormSchema,
}))

vi.mock('../../triggers/new-submission/remove-mrf-steps', () => ({
  removeMrfSteps: mocks.removeMrfSteps,
}))

vi.mock('../../triggers/new-submission/create-mrf-steps', () => ({
  createMrfSteps: mocks.createMrfSteps,
}))

vi.mock('../../triggers/new-submission/get-workflow-data', () => ({
  parseWorkflowData: mocks.parseWorkflowData,
}))

vi.mock('../../common/webhook-settings', () => ({
  registerWebhookUrl:
    vi.fn<
      (typeof import('../../common/webhook-settings'))['registerWebhookUrl']
    >(),
  verifyWebhookUrl:
    vi.fn<
      (typeof import('../../common/webhook-settings'))['verifyWebhookUrl']
    >(),
  getFormDetailsFromGlobalVariable: mocks.getFormDetailsFromGlobalVariable,
}))

describe('new submission trigger', () => {
  let executionStep: IExecutionStep

  beforeEach(() => {
    answerStepQueries()
    executionStep = {
      stepId: '123',
      dataOut: {
        fields: {
          textFieldId: {
            question: 'What is your name?',
            answer: 'herp derp',
            fieldType: 'textField',
            order: 1,
            myInfo: {
              attr: 'name',
            },
          },
          headerFieldId: {
            question: 'Section Header',
            fieldType: 'section',
            order: 2,
          },
        },
        verifiedSubmitterInfo: {
          uinFin: 'S1234567B',
          sgidUinFin: 'S1234567A',
          cpUid: 'U987654323PLUMBER',
          cpUen: 'S7654321Z',
        },
      },
    } as unknown as IExecutionStep
  })

  afterEach(() => {
    stepQueries.restore()
    vi.clearAllMocks()
  })

  describe('testRun', () => {
    const $ = {
      auth: { data: { formId: '123' } },
      user: { email: 'test@test.com' },
      step: {
        id: '123',
        position: 1,
      },
      flow: {
        id: 'flow-id',
      },
      pushTriggerItem: pushTriggerItemMock,
      getLastExecutionStep: getLastExecutionStepMock,
      app: apps.formsg,
    } as unknown as IGlobalVariable

    const mockData = {
      formId: '123',
      responses: {
        mockTextFieldId: {
          question: 'What is your name?',
          answer: 'herp derp',
        },
      },
    }

    const actualData = {
      formId: '123',
      submissionTime: '2025-06-17T14:25:14.195+08:00',
      responses: {
        textFieldId: {
          question: 'What is your age?',
          answer: 10,
        },
      },
    }

    beforeEach(() => {
      mocks.getMockData.mockResolvedValue(fromPartial(mockData))
      mocks.getFormDetailsFromGlobalVariable.mockReturnValue({
        userEmail: 'test@test.com',
        webhookUrl: 'https://plumber.gov.sg/webhooks/flow-id',
        formId: '123',
        env: 'prod',
      })
    })

    it('throws a config StepError when no connection is chosen', async () => {
      await expect(
        trigger.testRun!({ ...$, auth: {} } as unknown as IGlobalVariable, {
          preferMock: true,
        }),
      ).rejects.toMatchObject({
        message: expect.stringContaining('"name":"Missing FormSG connection"'),
        kind: 'config',
      })
    })

    it('throws an internal StepError when test run metadata is invalid', async () => {
      await expect(
        trigger.testRun!($, { preferMock: 'yes' } as unknown as {
          preferMock: boolean
        }),
      ).rejects.toMatchObject({
        message: expect.stringContaining('"name":"Something went wrong"'),
        kind: 'internal',
      })
    })

    it('should use mock data if preferMock is true and there is no past submission', async () => {
      getLastExecutionStepMock.mockResolvedValue(undefined)
      await trigger.testRun!($, { preferMock: true })
      expect(pushTriggerItemMock).toHaveBeenCalledWith({
        raw: mockData,
        meta: {
          internalId: '',
          isMock: true,
          lastTestSubmissionDate: undefined,
          formFieldIds: [],
        },
      })
    })

    it('should use mock data if preferMock is true even though there is past submission', async () => {
      getLastExecutionStepMock.mockResolvedValue(
        pastSubmission({
          dataOut: actualData,
          createdAt: '2025-06-16 07:06:30.155+00',
        }),
      )
      await trigger.testRun!($, { preferMock: true })
      expect(pushTriggerItemMock).toHaveBeenCalledWith({
        raw: mockData,
        meta: {
          internalId: '',
          isMock: true,
          lastTestSubmissionDate: new Date(
            '2025-06-17T14:25:14.195+08:00',
          ).toISOString(),
          formFieldIds: [],
        },
      })
    })

    it('should use mock data if testRunMetadata is undefined and there is no past submission', async () => {
      getLastExecutionStepMock.mockResolvedValue(undefined)
      await trigger.testRun!($, undefined)
      expect(pushTriggerItemMock).toHaveBeenCalledWith({
        raw: mockData,
        meta: {
          internalId: '',
          isMock: true,
          lastTestSubmissionDate: undefined,
          formFieldIds: [],
        },
      })
    })

    it('should use last test submission if testRunMetadata is undefined and there is past submission', async () => {
      getLastExecutionStepMock.mockResolvedValue(
        pastSubmission({
          dataOut: actualData,
          createdAt: '2025-06-16 07:06:30.155+00',
        }),
      )
      await trigger.testRun!($, undefined)
      expect(pushTriggerItemMock).toHaveBeenCalledWith({
        raw: actualData,
        meta: {
          internalId: '',
          isMock: false,
          lastTestSubmissionDate: new Date(
            '2025-06-17T14:25:14.195+08:00',
          ).toISOString(),
          formFieldIds: [],
        },
      })
    })

    it('should use last test submission if preferMock is false and there is past submission', async () => {
      getLastExecutionStepMock.mockResolvedValue(
        pastSubmission({
          dataOut: actualData,
          createdAt: '2025-06-16 07:06:30.155+00',
        }),
      )
      await trigger.testRun!($, { preferMock: false })
      expect(pushTriggerItemMock).toHaveBeenCalledWith({
        raw: actualData,
        meta: {
          internalId: '',
          isMock: false,
          lastTestSubmissionDate: new Date(
            '2025-06-17T14:25:14.195+08:00',
          ).toISOString(),
          formFieldIds: [],
        },
      })
    })

    it('should use mock data if preferMock is false and there is no past submission', async () => {
      getLastExecutionStepMock.mockResolvedValue(undefined)
      await trigger.testRun!($, { preferMock: false })
      expect(pushTriggerItemMock).toHaveBeenCalledWith({
        raw: mockData,
        meta: {
          internalId: '',
          isMock: true,
          lastTestSubmissionDate: undefined,
          formFieldIds: [],
        },
      })
    })

    it('should store the createdAt time if submissionTime is not available', async () => {
      getLastExecutionStepMock.mockResolvedValue(
        pastSubmission({
          dataOut: { ...actualData, submissionTime: undefined },
          createdAt: '2025-06-16 07:06:30.155+00',
        }),
      )
      await trigger.testRun!($, { preferMock: false })

      expect(pushTriggerItemMock).toHaveBeenCalledWith({
        raw: { ...actualData, submissionTime: undefined },
        meta: {
          internalId: '',
          isMock: false,
          lastTestSubmissionDate: new Date(
            '2025-06-16 07:06:30.155+00',
          ).toISOString(),
          formFieldIds: [],
        },
      })
    })

    it('should record the form field ids so the editor can flag deleted questions', async () => {
      getLastExecutionStepMock.mockResolvedValue(undefined)
      mocks.fetchFormSchema.mockResolvedValueOnce({
        form: {
          ...mockFormSchema.form,
          form_fields: [
            { _id: 'field-a', fieldType: 'textfield', title: 'Name' },
            { _id: 'field-b', fieldType: 'textfield', title: 'Age' },
          ],
        },
      })

      await trigger.testRun!($, { preferMock: true })

      expect(pushTriggerItemMock).toHaveBeenCalledWith({
        raw: mockData,
        meta: {
          internalId: '',
          isMock: true,
          lastTestSubmissionDate: undefined,
          formFieldIds: ['field-a', 'field-b'],
        },
      })
    })

    it('should call remove MRF steps function if the form is storage mode', async () => {
      getLastExecutionStepMock.mockResolvedValue(undefined)
      await trigger.testRun!($, { preferMock: false })
      expect(mocks.removeMrfSteps).toHaveBeenCalledOnce()
    })

    describe('MRF multirespondent flow', () => {
      const mrfWorkflowData: ParsedMrfWorkflow = {
        trigger: {
          defaultStepName: 'Step 1',
          type: 'static',
          fields: ['field-a'],
          formWorkflowStepId: 'step-001',
        },
        actions: [] as ParsedMrfWorkflowStep[],
      }

      it('should call createMrfSteps for multirespondent forms with workflow', async () => {
        getLastExecutionStepMock.mockResolvedValue(undefined)
        mocks.fetchFormSchema.mockResolvedValueOnce({
          form: {
            ...mockFormSchema.form,
            workflow: [
              {
                _id: 'step-001',
                edit: ['field-a'],
                workflow_type: 'static',
              },
            ],
            responseMode: 'multirespondent',
          },
        })
        mocks.parseWorkflowData.mockReturnValue(mrfWorkflowData)

        await trigger.testRun!($, { preferMock: true })

        expect(mocks.parseWorkflowData).toHaveBeenCalledOnce()
        expect(mocks.createMrfSteps).toHaveBeenCalledOnce()
        expect(mocks.removeMrfSteps).not.toHaveBeenCalled()
      })

      it('should throw StepError when createMrfSteps fails', async () => {
        getLastExecutionStepMock.mockResolvedValue(undefined)
        mocks.fetchFormSchema.mockResolvedValueOnce({
          form: {
            responseMode: 'multirespondent',
            publicKey: 'public_key',
            _id: 'form-id',
            title: 'form-title',
            status: 'form-status',
            form_fields: [],
            authType: 'none',
            isSubmitterIdCollectionEnabled: true,
            payments_field: undefined,
            workflow: [
              {
                _id: 'step-001',
                edit: ['field-a'],
                workflow_type: 'static',
              },
            ],
          },
        })
        mocks.parseWorkflowData.mockReturnValue(mrfWorkflowData)
        mocks.createMrfSteps.mockRejectedValueOnce(new Error('db error'))

        const error = await trigger.testRun!($, { preferMock: true }).catch(
          (error_) => error_,
        )

        expect(error).toMatchObject({
          message: expect.stringContaining('"name":"Error syncing MRF steps"'),
          kind: 'internal',
        })
        expect(error.message).toContain(PLUMBER_SUPPORT_SOLUTION)
        expect(mocks.logError).toHaveBeenCalledWith('Error syncing MRF steps', {
          event: 'formsg-sync-mrf-steps-failed',
          errorName: 'Error',
          errorMessage: 'db error',
          flowId: $.flow.id,
          stepId: $.step.id,
        })
      })

      it('should throw StepError when removeMrfSteps fails', async () => {
        getLastExecutionStepMock.mockResolvedValue(undefined)
        mocks.removeMrfSteps.mockRejectedValueOnce(new Error('db error'))

        const error = await trigger.testRun!($, { preferMock: true }).catch(
          (error_) => error_,
        )

        expect(error).toMatchObject({
          message: expect.stringContaining('"name":"Error removing MRF steps"'),
          kind: 'internal',
        })
        expect(error.message).toContain(PLUMBER_SUPPORT_SOLUTION)
      })

      it('should call removeMrfSteps for multirespondent forms with empty workflow', async () => {
        getLastExecutionStepMock.mockResolvedValue(undefined)
        mocks.fetchFormSchema.mockResolvedValueOnce({
          form: {
            ...mockFormSchema.form,
            workflow: [],
            responseMode: 'multirespondent',
          },
        })

        await trigger.testRun!($, { preferMock: true })

        expect(mocks.removeMrfSteps).toHaveBeenCalledOnce()
        expect(mocks.createMrfSteps).not.toHaveBeenCalled()
      })

      it('should call removeMrfSteps for multirespondent forms with undefined workflow', async () => {
        getLastExecutionStepMock.mockResolvedValue(undefined)
        mocks.fetchFormSchema.mockResolvedValueOnce({
          form: {
            ...mockFormSchema.form,
            responseMode: 'multirespondent',
            workflow: undefined,
          },
        })

        await trigger.testRun!($, { preferMock: true })

        expect(mocks.removeMrfSteps).toHaveBeenCalledOnce()
        expect(mocks.createMrfSteps).not.toHaveBeenCalled()
      })
    })
  })
  describe('dataOut metadata', () => {
    it('ensures that only question, answer and answerArray props are visible', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!
      const visibleProps = ['question', 'answer', 'answerArray']

      // only myInfo contains IDataOutMetadata instead of IDataOutMetadatum
      expect(
        (metadata.fields.textFieldId.myInfo as IDataOutMetadata)['attr']
          .isHidden,
      ).toStrictEqual(true)

      for (const [propName, data] of Object.entries(
        metadata.fields.textFieldId,
      )) {
        if (propName === 'myInfo') {
          continue
        }

        expect((data as IDataOutMetadatum).isHidden).toStrictEqual(
          visibleProps.includes(propName) ? undefined : true,
        )
      }
    })

    it('changes the question label to "Question #n"', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!

      expect(metadata.fields.textFieldId.question.label).toStrictEqual(
        'Question 1',
      )
    })

    it('changes the answer label to "1. What is your name?"', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!

      expect(metadata.fields.textFieldId.answer.label).toStrictEqual(
        '1. What is your name?',
      )
    })

    it('positions the answer after the question', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!

      expect(metadata.fields.textFieldId.question.order).toBeLessThan(
        metadata.fields.textFieldId.answer.order,
      )
    })

    it('should computes order for questions and answers even if order is not provided', async () => {
      const fields = executionStep.dataOut!.fields as IJSONObject
      delete fields.textFieldId

      // generate a few fields
      for (let i = 0; i < 10; i++) {
        fields[`textFieldId${i + 1}`] = {
          question: `What is your name? ${i}`,
          answer: 'herp derp',
          fieldType: 'textField',
          order: i < 5 ? i + 1 : null,
        }
      }

      const metadata = (await trigger.getDataOutMetadata!(executionStep))!

      expect(metadata.fields.textFieldId1.question.order).toBe(1)
      expect(metadata.fields.textFieldId1.answer.order).toBe(1.1)
      expect(metadata.fields.textFieldId2.question.order).toBe(2)
      expect(metadata.fields.textFieldId2.answer.order).toBe(2.1)
      expect(metadata.fields.textFieldId5.question.order).toBe(5)
      expect(metadata.fields.textFieldId5.answer.order).toBe(5.1)
      expect(metadata.fields.textFieldId6.question.order).toBe(6)
      expect(metadata.fields.textFieldId6.answer.order).toBe(6.1)
    })

    it('sets a label for SingPass verified NRIC/FIN', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!
      expect(metadata.verifiedSubmitterInfo.uinFin.label).toStrictEqual(
        'NRIC/FIN (Verified)',
      )
    })

    it('sets a label for sgID verified NRIC/FIN', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!
      expect(metadata.verifiedSubmitterInfo.sgidUinFin.label).toStrictEqual(
        'NRIC/FIN (Verified)',
      )
    })

    it('sets a label for verified CorpPass UEN', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!
      expect(metadata.verifiedSubmitterInfo.cpUen.label).toStrictEqual(
        'CorpPass UEN (Verified)',
      )
    })

    it('sets a label for verified CorpPass UID', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!
      expect(metadata.verifiedSubmitterInfo.cpUid.label).toStrictEqual(
        'CorpPass UID (Verified)',
      )
    })

    it('sets a label for verified CorpPass UEN', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!
      expect(metadata.verifiedSubmitterInfo.cpUen.label).toStrictEqual(
        'CorpPass UEN (Verified)',
      )
    })

    it('sets type to file for attachment answers', async () => {
      executionStep.dataOut!.fields = {
        fileFieldId: {
          question: 'Attach a file.',
          answer: 's3:bucket_name:abcd/efg/my file.txt',
          fieldType: 'attachment',
        },
      }

      const metadata = (await trigger.getDataOutMetadata!(executionStep))!
      expect(metadata.fields.fileFieldId.answer.type).toStrictEqual('file')
    })

    it('sets displayed value for attachment answers', async () => {
      executionStep.dataOut!.fields = {
        fileFieldId: {
          question: 'Attach a file.',
          answer: 's3:bucket_name:abcd/efg/my file.txt',
          fieldType: 'attachment',
        },
      }

      const metadata = (await trigger.getDataOutMetadata!(executionStep))!
      expect(metadata.fields.fileFieldId.answer.displayedValue).toStrictEqual(
        'my file.txt',
      )
    })

    it('sets label to the associated question for attachment answers with question number', async () => {
      executionStep.dataOut!.fields = {
        fileFieldId: {
          question: 'Attach a file.',
          answer: 's3:bucket_name:abcd/efg/my file.txt',
          fieldType: 'attachment',
        },
      }

      const metadata = (await trigger.getDataOutMetadata!(executionStep))!
      expect(metadata.fields.fileFieldId.answer.label).toStrictEqual(
        '1. Attach a file.',
      )
    })

    it('should hide header answers but not questions', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!
      expect(metadata.fields.headerFieldId.answer.isHidden).toBe(true)
      expect(metadata.fields.headerFieldId.question.isHidden).toBeFalsy()
    })

    it('collapses question variables', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!
      expect(
        metadata.fields.textFieldId.question.isCollapsedByDefault,
      ).toStrictEqual(true)
    })

    it('flags question variables as fixed text', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!
      expect(metadata.fields.textFieldId.question.isFixed).toBe(true)
      expect(metadata.fields.textFieldId.answer.isFixed).toBeUndefined()
    })

    it('should handle null dataOut', async () => {
      executionStep.dataOut = null as unknown as IJSONObject

      const metadata = await trigger.getDataOutMetadata!(executionStep)
      expect(metadata).toStrictEqual(null)
    })

    it('should handle undefined `dataOut.fields` property', async () => {
      executionStep.dataOut = {}

      const metadata = await trigger.getDataOutMetadata!(executionStep)
      expect(metadata).toStrictEqual(null)
    })

    describe('formsg payments', () => {
      beforeEach(() => {
        executionStep.dataOut!.paymentContent = {
          type: 'payment_charge',
          status: 'succeeded',
          payer: 'ken@open.gov.sg',
          url: 'https://form.gov.sg/api/v3/payments/abcde/12345/invoice/download',
          paymentIntent: 'pi_3OfIXUC0kzPzcBpr1WOcsRKD',
          amount: '1.00',
          productService: '1 x 1',
          dateTime: '2024-02-02T08:56:08.000Z',
          transactionFee: '0.54',
        }
      })

      it('should set labels for payment data', async () => {
        const metadata = (await trigger.getDataOutMetadata!(executionStep))!

        expect(metadata).toHaveProperty('paymentContent')

        for (const key of Object.keys(
          executionStep.dataOut!.paymentContent as IJSONObject,
        )) {
          expect(metadata.paymentContent).toHaveProperty(key)
          expect(metadata.paymentContent[key]).toHaveProperty('label')
          expect(metadata.paymentContent[key].label).toBeTypeOf('string')
          expect(metadata.paymentContent[key].label.length).toBeGreaterThan(0)
        }
      })

      it('should not error out even if some payment fields are not provided', async () => {
        delete (executionStep.dataOut!.paymentContent as IJSONObject)
          .productService
        delete (executionStep.dataOut!.paymentContent as IJSONObject).url

        const metadata = (await trigger.getDataOutMetadata!(executionStep))!

        // Also check that metadata is still provided for the other fields.
        for (const key of Object.keys(
          executionStep.dataOut!.paymentContent as IJSONObject,
        )) {
          expect(metadata.paymentContent[key].label.length).toBeGreaterThan(0)
        }
      })

      it('should not error out if new payment fields are added', async () => {
        const paymentContentObject = executionStep.dataOut!
          .paymentContent as IJSONObject

        paymentContentObject.futureProp = 'sample data'

        const metadata = (await trigger.getDataOutMetadata!(executionStep))!

        // Also check that metadata is still provided for the known fields
        for (const key of Object.keys(
          executionStep.dataOut!.paymentContent as IJSONObject,
        )) {
          if (key === 'futureProp') {
            continue
          }

          expect(metadata.paymentContent[key].label.length).toBeGreaterThan(0)
        }
      })

      it('should not have payment metadata if there is no paymentContent in dataOut', async () => {
        delete (executionStep.dataOut as IJSONObject).paymentContent

        const metadata = await trigger.getDataOutMetadata!(executionStep)
        expect(metadata).not.toHaveProperty('paymentContent')
      })
    })
  })
})

describe('new submission trigger for answer array fields', () => {
  let executionStep: IExecutionStep

  beforeEach(() => {
    answerStepQueries()
    executionStep = {
      stepId: '123',
      dataOut: {
        fields: {
          textFieldId1: {
            question: 'Have you had your meals?',
            fieldType: 'checkbox',
            order: 1,
            answerArray: ['lunch', 'dinner'],
          },
          textFieldId2: {
            question:
              'What are your hobbies? When do you do them? (activity, time)',
            fieldType: 'table',
            order: 2,
            answerArray: [
              ['sleeping', 'night'],
              ['eating', 'all day'],
            ],
            answer: JSON.stringify({
              rows: [
                {
                  data: {
                    [Buffer.from('Column 1').toString('hex')]: 'sleeping',
                    [Buffer.from('Column 2').toString('hex')]: 'night',
                  },
                },
                {
                  data: {
                    [Buffer.from('Column 1').toString('hex')]: 'eating',
                    [Buffer.from('Column 2').toString('hex')]: 'all day',
                  },
                },
              ],
              columns: [
                {
                  id: Buffer.from('Column 1').toString('hex'),
                  label: 'Column 1',
                  name: 'Column 1',
                  value: `data.rows.*.data.${Buffer.from('Column 1').toString(
                    'hex',
                  )}`,
                },
                {
                  id: Buffer.from('Column 2').toString('hex'),
                  label: 'Column 2',
                  name: 'Column 2',
                  value: `data.rows.*.data.${Buffer.from('Column 2').toString(
                    'hex',
                  )}`,
                },
              ],
            }),
          },
          textFieldId3: {
            question: 'Unknown question',
            fieldType: 'unknown',
            order: 3,
            answerArray: ['weird', 'strange'],
          },
          addressFieldComplete: {
            question: 'What is your address?',
            fieldType: 'address',
            order: 4,
            answerArray: [
              '51',
              'BRAS BASAH ROAD',
              'Lazada One',
              '#08-888',
              '189554',
            ],
          },
          addressFieldPartial: {
            question: 'What is your address?',
            fieldType: 'address',
            order: 5,
            answerArray: ['51', 'BRAS BASAH ROAD', '', '', '189554'], // Some empty fields
          },
          signatureField: {
            question: 'Sign here',
            fieldType: 'signature',
            order: 6,
            answerArray: [
              'draw',
              '[[123.45, 123.45, 0.5], [543.21, 543.21, 0.5]]',
            ],
          },
        },
      },
    } as unknown as IExecutionStep
  })

  afterEach(() => {
    stepQueries.restore()
  })

  describe('dataOut metadata', () => {
    it('changes the question label to "Question 1"', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!

      expect(metadata.fields.textFieldId1.question.label).toStrictEqual(
        'Question 1',
      )
    })

    it('Checkbox type: changes the answerArray label to a single response', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!
      const array = metadata.fields.textFieldId1.answerArray
      // type will be array instead of text!
      expect(array).toStrictEqual({
        type: 'array',
        label: '1. Have you had your meals?',
        order: 1.1,
      })
    })

    it('changes the question label to "Question 2"', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!

      expect(metadata.fields.textFieldId2.question.label).toStrictEqual(
        'Question 2',
      )
    })

    it('Table type: changes the answerArray label to a group of rows and columns', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!
      const array = metadata.fields.textFieldId2.answerArray

      for (let i = 0; i < array.length; i++) {
        const nestedArray = array[i]

        for (let j = 0; j < array.length; j++) {
          expect(nestedArray[j].label).toBe(
            `2. Row ${i + 1} ${
              j === 0 ? 'activity' : 'time'
            } - What are your hobbies? When do you do them?`,
          )
        }
      }
    })

    it('changes the question label to "Question 3"', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!

      expect(metadata.fields.textFieldId3.question.label).toStrictEqual(
        'Question 3',
      )
    })

    it('Unknown type: answerArray label should be undefined', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!
      expect(metadata.fields.textFieldId3.answerArray).toBeUndefined()
    })

    it('Address type: includes all address fields', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!

      const addressMetadata = metadata.fields.addressFieldComplete
        .answerArray as IDataOutMetadatum[]

      expect(addressMetadata).toHaveLength(5)
      ADDRESS_LABELS.forEach((label, index) => {
        expect(addressMetadata[index].label).toStrictEqual(
          `4.${index + 1}. ${label} - What is your address?`,
        )
      })
    })

    it('Address type: includes all metadata for empty address fields', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!

      const addressMetadata = metadata.fields.addressFieldPartial
        .answerArray as IDataOutMetadatum[]

      ADDRESS_LABELS.forEach((label, index) => {
        expect(addressMetadata[index].label).toStrictEqual(
          `5.${index + 1}. ${label} - What is your address?`,
        )
      })
    })

    it('Signature type: includes all metadata for signature fields but it is hidden', async () => {
      const metadata = (await trigger.getDataOutMetadata!(executionStep))!

      const signatureMetadata = metadata.fields.signatureField
        .answerArray as IDataOutMetadatum[]

      expect(signatureMetadata).toHaveLength(2)
      signatureMetadata.forEach((metadata, index) => {
        expect(metadata.isHidden).toStrictEqual(true)
        expect(metadata.label).toStrictEqual(`6.${index + 1}. Sign here`)
      })
    })
  })
})
