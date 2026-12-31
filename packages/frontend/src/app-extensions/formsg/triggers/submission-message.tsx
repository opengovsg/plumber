import type { IStep } from '@plumber/types'
import { DateTime } from 'luxon'
import { useContext } from 'react'
import { z } from 'zod'

import type { CheckStepMessageExtensionProps } from '@/app-extensions/types'
import { truncateConditionLabel } from '@/components/FlowStepGroup/helpers/truncateConditionLabel'
import GuidingMessage, {
  MAX_VALUE_LENGTH,
  MessageValue,
} from '@/components/FlowStepTestController/GuidingMessage'
import { MrfContext } from '@/contexts/MrfContext'
import { isMrfApprovalStep, MRF_ACTION_KEY } from '@/helpers/formsg'

const SCREEN_NAME_SEPARATOR = ' - '

const mrfParametersSchema = z.object({
  mrf: z.object({ defaultStepName: z.string() }),
})

const formWorkflowStepSchema = z.object({
  mrf: z.object({ formWorkflowStepId: z.string() }),
})

const dataOutSchema = z.object({
  submissionTime: z.string(),
  // Only multi-step forms have this.
  workflowContent: z
    .object({
      workflow: z.array(z.object({ _id: z.string() })),
      workflowStep: z.number(),
    })
    .optional(),
})

const getFormName = (step: IStep): string | null => {
  const screenName = step.connection?.formattedData?.screenName

  if (typeof screenName !== 'string') {
    return null
  }

  // The screen name is "<form ID> - <title>", and a title can hold the
  // separator too.
  const [, ...titleParts] = screenName.split(SCREEN_NAME_SEPARATOR)

  return titleParts.join(SCREEN_NAME_SEPARATOR).trim() || null
}

// IMPORTANT: `metadata.lastTestSubmissionDate` falls back to the time of an
// earlier check, so it cannot say when someone submitted the form.
const getSubmissionDate = (
  step: IStep,
  rawDataOut: CheckStepMessageExtensionProps['executionStep']['dataOut'],
): string | null => {
  const dataOut = dataOutSchema.safeParse(rawDataOut)

  if (!dataOut.success) {
    return null
  }

  const { submissionTime, workflowContent } = dataOut.data

  // `submissionTime` belongs to the latest submitted step of the form, so it is
  // wrong for the steps before it.
  if (workflowContent) {
    const { workflow, workflowStep } = workflowContent

    const formStepId =
      step.key === MRF_ACTION_KEY
        ? formWorkflowStepSchema.safeParse(step.parameters).data?.mrf
            .formWorkflowStepId
        : workflow[0]?._id

    if (!formStepId || workflow[workflowStep]?._id !== formStepId) {
      return null
    }
  }

  const date = DateTime.fromISO(submissionTime)

  return date.isValid
    ? date.toFormat("dd MMM yyyy 'at' HH:mm", { locale: 'en-US' })
    : null
}

const MrfStepLabel = ({ step }: { step: IStep }): JSX.Element => {
  const { mrfSteps } = useContext(MrfContext)

  // The trigger is step 1 of the form.
  const stepNumber = mrfSteps.findIndex(({ id }) => id === step.id) + 2

  const name = mrfParametersSchema
    .safeParse(step.parameters)
    .data?.mrf.defaultStepName.trim()

  // The backend's placeholder for an unnamed step only repeats the number.
  const hasOwnName = Boolean(name) && name !== `MRF Step ${stepNumber}`

  return (
    <>
      step {stepNumber}
      {hasOwnName && (
        <>
          {' '}
          (
          <MessageValue>
            {truncateConditionLabel(name ?? '', MAX_VALUE_LENGTH)}
          </MessageValue>
          )
        </>
      )}{' '}
      of{' '}
    </>
  )
}

const SubmissionMessage = ({
  step,
  executionStep,
}: CheckStepMessageExtensionProps): JSX.Element => {
  const formName = getFormName(step)
  const submissionDate = getSubmissionDate(step, executionStep.dataOut)

  const realDataSource = submissionDate
    ? `from the submission on ${submissionDate}`
    : 'from a form submission'

  return (
    <GuidingMessage>
      This pipe runs each time{' '}
      {isMrfApprovalStep(step) ? 'an approver' : 'someone'} submits{' '}
      {step.key === MRF_ACTION_KEY && <MrfStepLabel step={step} />}
      {formName ? (
        <MessageValue>
          {truncateConditionLabel(formName, MAX_VALUE_LENGTH)}
        </MessageValue>
      ) : (
        'your form'
      )}
      . The values below are{' '}
      {executionStep.metadata?.isMock
        ? 'mock data made from your form fields'
        : realDataSource}
      . You can use these values in later steps.
    </GuidingMessage>
  )
}

export default SubmissionMessage
