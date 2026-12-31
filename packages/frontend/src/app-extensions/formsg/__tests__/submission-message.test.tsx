// @vitest-environment jsdom
import type { IExecutionStep, IStep } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { Settings } from 'luxon'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, describe, expect, it } from 'vitest'

import { getExtension } from '@/app-extensions'
import { MrfContext } from '@/contexts/MrfContext'

const FORM_ID = '654ab1234abc1a012345f1e0'
const MOCK_SOURCE = 'mock data made from your form fields'

beforeAll(() => {
  Settings.defaultZone = 'Asia/Singapore'
})

interface RenderOptions {
  screenName?: string
  metadata?: IExecutionStep['metadata']
  dataOut?: IExecutionStep['dataOut']
  /** Renders the second MRF step after the trigger when set. */
  mrf?: {
    defaultStepName: string
    approvalField?: string
    formWorkflowStepId?: string
  }
}

const renderMessage = ({
  screenName = `${FORM_ID} - Staff townhall`,
  metadata = { isMock: true },
  dataOut = {},
  mrf,
}: RenderOptions = {}): string => {
  const step = fromPartial<IStep>({
    id: 'step-under-test',
    appKey: 'formsg',
    key: mrf ? 'mrfSubmission' : 'newSubmission',
    connection: { formattedData: { screenName } },
    parameters: mrf ? { mrf } : {},
  })

  const Message = getExtension(step.appKey, step.key)?.CheckStepMessage

  if (!Message) {
    throw new Error(`No message for ${step.key}`)
  }

  const container = document.createElement('div')
  container.innerHTML = renderToStaticMarkup(
    <MrfContext.Provider
      value={fromPartial({
        mrfSteps: [fromPartial<IStep>({ id: 'earlier-mrf-step' }), step],
      })}
    >
      <Message
        step={step}
        executionStep={fromPartial<IExecutionStep>({ metadata, dataOut })}
      />
    </MrfContext.Provider>,
  )

  for (const style of container.querySelectorAll('style')) {
    style.remove()
  }

  return container.textContent ?? ''
}

const message = (event: string, source: string): string =>
  `This pipe runs each time ${event}. The values below are ${source}. You can use these values in later steps.`

describe('FormSG message', () => {
  it('names the form and says the values are mock data', () => {
    expect(renderMessage()).toBe(
      message('someone submits Staff townhall', MOCK_SOURCE),
    )
  })

  it.each([
    [true, MOCK_SOURCE],
    [false, 'from the submission on 10 Sep 2026 at 10:15'],
    [undefined, 'from the submission on 10 Sep 2026 at 10:15'],
  ])('describes the values when isMock is %s', (isMock, source) => {
    expect(
      renderMessage({
        metadata: { isMock },
        dataOut: { submissionTime: '2026-09-10T10:15:00.000+08:00' },
      }),
    ).toBe(message('someone submits Staff townhall', source))
  })

  it('does not pass off an earlier check as the submission date', () => {
    expect(
      renderMessage({
        metadata: {
          isMock: false,
          lastTestSubmissionDate: '2026-12-10T02:15:00.000Z',
        },
      }),
    ).toContain('The values below are from a form submission.')
  })

  it.each([
    [`[UAT] ${FORM_ID} - Leave - Annual`, 'Leave - Annual'],
    [FORM_ID, 'your form'],
  ])('reads the form title from "%s"', (screenName, formName) => {
    expect(renderMessage({ screenName })).toContain(
      `someone submits ${formName}.`,
    )
  })
})

describe('FormSG multi-step form message', () => {
  it.each([
    [
      { defaultStepName: 'Approver', approvalField: 'abc' },
      'an approver submits step 3 (Approver) of Staff townhall',
    ],
    [
      { defaultStepName: 'Officer details' },
      'someone submits step 3 (Officer details) of Staff townhall',
    ],
    [
      { defaultStepName: 'MRF Step 3' },
      'someone submits step 3 of Staff townhall',
    ],
  ])('describes %j', (mrf, event) => {
    expect(renderMessage({ mrf })).toBe(message(event, MOCK_SOURCE))
  })
})

describe('Submission date of a multi-step form', () => {
  const dataOut = (workflowStep: number) => ({
    submissionTime: '2026-09-10T11:00:00.000+08:00',
    workflowContent: {
      workflow: [{ _id: 'first' }, { _id: 'approval' }, { _id: 'last' }],
      workflowStep,
      submittedSteps: [
        { submittedAt: '2026-09-10T01:00:00.000Z' },
        { submittedAt: '2026-09-10T02:00:00.000Z' },
        { submittedAt: '2026-09-10T03:00:00.000Z' },
      ].slice(0, workflowStep + 1),
    },
  })

  const DATED = 'from the submission on 10 Sep 2026 at 11:00'
  const UNDATED = 'from a form submission'

  it.each([
    [undefined, 0, DATED],
    [undefined, 2, UNDATED],
    ['approval', 1, DATED],
    ['approval', 2, UNDATED],
    ['last', 2, DATED],
    [undefined, 7, UNDATED],
  ])(
    'for form step %s when the latest step is %i',
    (formWorkflowStepId, workflowStep, source) => {
      expect(
        renderMessage({
          metadata: { isMock: false },
          dataOut: dataOut(workflowStep),
          ...(formWorkflowStepId && {
            mrf: { defaultStepName: 'Step', formWorkflowStepId },
          }),
        }),
      ).toContain(`The values below are ${source}.`)
    },
  )

  it('shows no date when it cannot read the form steps', () => {
    expect(
      renderMessage({
        metadata: { isMock: false },
        dataOut: { ...dataOut(0), workflowContent: {} },
      }),
    ).toContain(`The values below are ${UNDATED}.`)
  })
})
