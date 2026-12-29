import type { IGlobalVariable, IRawTrigger } from '@plumber/types'
import type { RelatedQueryBuilder } from 'objection'
import { z } from 'zod'

import StepError from '@/errors/step'
import logger from '@/helpers/logger'
import type ExecutionStep from '@/models/execution-step'

import getDataOutMetadata from '../../common/get-data-out-metadata'
import { getFormDetailsFromGlobalVariable } from '../../common/webhook-settings'
import { createMrfSteps } from './create-mrf-steps'
import { fetchFormSchema } from './fetch-form-schema'
import getMockData from './get-mock-data'
import { parseWorkflowData } from './get-workflow-data'
import { removeMrfSteps } from './remove-mrf-steps'

const formsgTestRunMetadataSchema = z
  .object({
    preferMock: z.boolean().optional(),
  })
  .default({ preferMock: false })

export const NricFilter = {
  None: 'none',
  Remove: 'remove',
  Mask: 'mask',
  Hash: 'hash',
}

const trigger: IRawTrigger = {
  name: 'New form response',
  key: 'newSubmission',
  type: 'webhook',
  description: 'This workflow starts when a new form response is received',
  webhookTriggerInstructions: {
    hideWebhookUrl: true,
    errorMsg:
      'Make a new submission to the form you connected and test the step again.',
  },
  arguments: [
    {
      label: 'NRIC Filter',
      key: 'nricFilter',
      type: 'dropdown' as const,
      description: 'Choose how to handle NRIC/FINs',
      required: false,
      variables: false,
      value: NricFilter.None,
      // Advanced setting; not something the AI Builder should ask about.
      hiddenFromAiIf: {
        op: 'always_true',
      },
      options: [
        {
          label: 'Do nothing',
          value: NricFilter.None,
        },
        {
          label: 'Remove NRICs',
          value: NricFilter.Remove,
        },
        {
          label: 'Mask NRICs, e.g. S1234567A → xxxxx567A',
          value: NricFilter.Mask,
        },
        {
          label:
            'Hash NRICs, e.g. S1234567A → 5f4dcc3b5aa765d61d8327deb882cf99',
          value: NricFilter.Hash,
        },
      ],
      showOptionValue: false,
    },
  ],

  getDataOutMetadata,

  async testRun($: IGlobalVariable, testRunMetadata?: { preferMock: boolean }) {
    if (!$.auth.data) {
      throw new StepError({
        name: 'Missing FormSG connection',
        solution:
          'Click on choose connection and set up your form credentials.',
        kind: 'config',
      })
    }

    const testRunMetadataRes =
      formsgTestRunMetadataSchema.safeParse(testRunMetadata)

    if (!testRunMetadataRes.success) {
      throw new StepError({
        name: 'Something went wrong',
        solution: 'Invalid test run metadata. Please refresh and try again.',
        kind: 'internal',
      })
    }

    // data out should never be empty after test step is pressed once: either mock or actual data
    const { formId } = getFormDetailsFromGlobalVariable($)

    // We use last actual submission test execution step execution step
    const lastSubmittedTestExecutionStep = await $.getLastExecutionStep({
      testRunOnly: true,
      additionalFilter: (qb: RelatedQueryBuilder<ExecutionStep>) =>
        qb.andWhereRaw("(metadata->>'isMock')::boolean IS DISTINCT FROM true"),
    })

    const hasNoPastSubmission =
      !lastSubmittedTestExecutionStep ||
      lastSubmittedTestExecutionStep?.dataOut?.formId !== formId

    const shouldUseMockData =
      hasNoPastSubmission || testRunMetadataRes.data.preferMock

    const formSchema = await fetchFormSchema($, formId)

    if (
      formSchema.form.responseMode === 'multirespondent' &&
      // if the workflow is not set up, we treat it as a single respondent form
      (formSchema.form.workflow?.length ?? 0) > 0
    ) {
      // Create MRF steps for multirespondent forms
      const mrfWorkflowData = parseWorkflowData($, formSchema)

      try {
        await createMrfSteps($, mrfWorkflowData)
      } catch (error) {
        logger.error('Error syncing MRF steps', {
          event: 'formsg-sync-mrf-steps-failed',
          errorName: error instanceof Error ? error.name : typeof error,
          errorMessage: error instanceof Error ? error.message : String(error),
          flowId: $.flow.id,
          stepId: $.step.id,
        })
        throw new StepError({
          name: 'Error syncing MRF steps',
          solution:
            'This should not happen. Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
          kind: 'internal',
        })
      }
    } else {
      // remove mrf object from parameters and remove mrf steps (if any)
      try {
        await removeMrfSteps($.flow.id)
      } catch {
        throw new StepError({
          name: 'Error removing MRF steps',
          solution:
            'This should not happen. Please contact [Plumber support](https://go.gov.sg/plumber-support) for assistance.',
          kind: 'internal',
        })
      }
    }

    // if test with mock data is selected OR no past submission exists
    // we use mock data
    const testData = shouldUseMockData
      ? await getMockData($, formSchema)
      : // A past submission exists here, so dataOut is set.
        (lastSubmittedTestExecutionStep?.dataOut ?? {})

    // If for some reason the submission time is not available, use the createdAt time
    const lastFormSubmissionTime =
      (lastSubmittedTestExecutionStep?.dataOut?.submissionTime as string) ??
      lastSubmittedTestExecutionStep?.createdAt

    const lastTestSubmissionDate = lastFormSubmissionTime
      ? new Date(lastFormSubmissionTime).toISOString()
      : undefined

    // if different or no form is detected, use mock data
    await $.pushTriggerItem({
      raw: testData,
      meta: {
        internalId: '',
        isMock: shouldUseMockData,
        lastTestSubmissionDate,
        // The editor uses this to flag variables whose question was deleted.
        // dataOut cannot prove deletion because submissions omit questions that
        // were hidden by logic or left unanswered.
        formFieldIds: formSchema.form.form_fields?.map((field) => field._id),
      },
    })
  },
}

export default trigger
