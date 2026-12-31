// @vitest-environment jsdom
import type { IExecutionStep, IJSONObject, IStep } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import type { ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { getExtension } from '@/app-extensions'
import ThemeProvider from '@/components/ThemeProvider'
import { EditorContext } from '@/contexts/Editor'
import { StepsToDisplayContext } from '@/contexts/StepsToDisplay'

const FORM_STEP_ID = '11111111-1111-4111-8111-111111111111'
const TILE_STEP_ID = '22222222-2222-4222-8222-222222222222'

const STATUS = `{{step.${FORM_STEP_ID}.fields.abc.answer}}`
const OTHER_STATUS = `{{step.${TILE_STEP_ID}.row.def}}`
const ROW_COUNT = `{{step.${TILE_STEP_ID}.rowsFound}}`

const formStep = fromPartial<IStep>({
  id: FORM_STEP_ID,
  appKey: 'formsg',
  key: 'newSubmission',
  type: 'trigger',
  position: 1,
  config: {},
})

const tileStep = fromPartial<IStep>({
  id: TILE_STEP_ID,
  appKey: 'tiles',
  key: 'findMultipleRows',
  type: 'action',
  position: 2,
  config: {},
})

type EditorValue = ComponentProps<typeof EditorContext.Provider>['value']

const renderMessage = (
  key: string,
  parameters: IJSONObject,
  dataOut: IJSONObject | null,
  {
    isMock = true,
    label = 'Status',
    stepName = 'Find attendees',
    isInsideBranch = false,
    isInsideRepeat = false,
  } = {},
): string => {
  const Message = getExtension('toolbox', key)?.CheckStepMessage

  if (!Message) {
    throw new Error(`No message for ${key}`)
  }

  const step = fromPartial<IStep>({
    id: 'step-under-test',
    appKey: 'toolbox',
    key,
    parameters,
    config: {},
  })

  const branch = fromPartial<IStep>({
    id: 'branch',
    appKey: 'toolbox',
    key: 'ifThen',
    parameters: {},
    config: { endStepId: isInsideBranch ? step.id : 'branch' },
  })

  const repeat = fromPartial<IStep>({
    id: 'repeat',
    appKey: 'toolbox',
    key: 'forEach',
    parameters: {},
    config: {},
  })

  const markup = renderToStaticMarkup(
    <ThemeProvider>
      <EditorContext.Provider
        value={fromPartial<EditorValue>({
          allApps: [],
          flow: {
            steps: [formStep, { ...tileStep, config: { stepName } }],
          },
          testExecutionSteps: [
            { stepId: FORM_STEP_ID, metadata: { isMock } },
            { stepId: TILE_STEP_ID, metadata: {} },
          ],
          varInfoMap: new Map([
            [STATUS, { label, testRunValue: 'Confirmed' }],
            [OTHER_STATUS, { label: 'Status', testRunValue: 'Pending' }],
            [ROW_COUNT, { label: 'Rows found', testRunValue: '3' }],
          ]),
        })}
      >
        <StepsToDisplayContext.Provider
          value={fromPartial({
            stepIdToOrder: { [FORM_STEP_ID]: 1, [TILE_STEP_ID]: 2 },
            actionStepsToDisplay: [
              tileStep,
              ...(isInsideRepeat ? [repeat] : []),
              branch,
              step,
            ],
            groupingActions: new Set(['toolbox-ifThen', 'toolbox-forEach']),
          })}
        >
          <Message
            step={step}
            executionStep={fromPartial<IExecutionStep>({ dataOut })}
          />
        </StepsToDisplayContext.Provider>
      </EditorContext.Provider>
    </ThemeProvider>,
  )

  const container = document.createElement('div')
  container.innerHTML = markup

  for (const style of container.querySelectorAll('style')) {
    style.remove()
  }

  return [...container.querySelectorAll('p')]
    .map((paragraph) => paragraph.textContent)
    .join(' ')
}

const row = (field: string, condition = 'equals', text = 'Confirmed') => ({
  field,
  is: 'is',
  condition,
  text,
})

const conditions = (...rows: ReturnType<typeof row>[]) => ({
  conditions: [{ rows }],
})

describe('If message', () => {
  it('says the branch would run when the condition is met', () => {
    expect(
      renderMessage('ifThen', conditions(row(STATUS)), {
        isConditionMet: true,
      }),
    ).toBe(
      'Would run this branch Steps in this branch run if Status is equal to Confirmed. The mock data from step 1 meets this condition.',
    )
  })

  it('says the branch would be skipped when the condition is not met', () => {
    expect(
      renderMessage('ifThen', conditions(row(STATUS)), {
        isConditionMet: false,
      }),
    ).toBe(
      'Would skip this branch Steps in this branch run if Status is equal to Confirmed. The mock data from step 1 does not meet this condition.',
    )
  })

  it('does not call real data mock data', () => {
    expect(
      renderMessage(
        'ifThen',
        conditions(row(STATUS)),
        { isConditionMet: true },
        { isMock: false },
      ),
    ).toContain('The data from step 1 meets this condition.')
  })

  it('names no step when the conditions use several steps', () => {
    expect(
      renderMessage(
        'ifThen',
        { conditions: [{ rows: [row(STATUS)] }, { rows: [row(ROW_COUNT)] }] },
        { isConditionMet: false },
      ),
    ).toBe(
      'Would skip this branch Steps in this branch run if its conditions are met. The current data does not meet them.',
    )
  })

  it('names no step when the condition uses no variables', () => {
    expect(
      renderMessage('ifThen', conditions(row('Yes', 'equals', 'Yes')), {
        isConditionMet: true,
      }),
    ).toContain('The current data meets this condition.')
  })

  it('ignores a value left over from before "is empty" was chosen', () => {
    expect(
      renderMessage('ifThen', conditions(row(STATUS, 'empty', ROW_COUNT)), {
        isConditionMet: false,
      }),
    ).toContain(
      'if Status is empty. The mock data from step 1 does not meet this condition.',
    )
  })

  it('cuts a long question label', () => {
    const message = renderMessage(
      'ifThen',
      conditions(row(STATUS)),
      { isConditionMet: true },
      { label: 'a'.repeat(200) },
    )

    expect(message).toContain(`if ${'a'.repeat(59)}… is equal to`)
  })

  it('does not spell out two variables that share a label', () => {
    expect(
      renderMessage('ifThen', conditions(row(STATUS, 'equals', OTHER_STATUS)), {
        isConditionMet: false,
      }),
    ).toBe(
      'Would skip this branch Steps in this branch run if its conditions are met. The current data does not meet them.',
    )
  })

  it('renders nothing for a malformed result', () => {
    expect(renderMessage('ifThen', conditions(row(STATUS)), {})).toBe('')
    expect(renderMessage('ifThen', conditions(row(STATUS)), null)).toBe('')
  })
})

describe('Only continue if message', () => {
  it.each([
    [true, 'Would continue to later steps', 'meets'],
    [false, 'Would stop here', 'does not meet'],
  ])('explains a result of %s', (result, pill, verb) => {
    expect(
      renderMessage('onlyContinueIf', conditions(row(STATUS)), { result }),
    ).toBe(
      `${pill} Later steps only run if Status is equal to Confirmed. The mock data from step 1 ${verb} this condition.`,
    )
  })

  it.each([
    [true, 'Would continue to later steps', 'meets'],
    [false, 'Would skip the rest of this branch', 'does not meet'],
  ])(
    'does not promise a full stop inside an If branch when %s',
    (result, pill, verb) => {
      expect(
        renderMessage(
          'onlyContinueIf',
          conditions(row(STATUS)),
          { result },
          { isInsideBranch: true },
        ),
      ).toBe(
        `${pill} Later steps in this branch only run if Status is equal to Confirmed. The mock data from step 1 ${verb} this condition.`,
      )
    },
  )

  it.each([
    [true, false, 'Would continue to later steps'],
    [false, false, 'Would skip the rest of this item'],
    [false, true, 'Would skip the rest of this branch'],
  ])(
    'does not promise a full stop inside Repeat when the result is %s and an If branch is %s',
    (result, isInsideBranch, pill) => {
      expect(
        renderMessage(
          'onlyContinueIf',
          conditions(row(STATUS)),
          { result },
          { isInsideRepeat: true, isInsideBranch },
        ),
      ).toMatch(new RegExp(`^${pill} Later steps`))
    },
  )

  it('does not spell out several conditions', () => {
    expect(
      renderMessage('onlyContinueIf', conditions(row(STATUS), row(STATUS)), {
        result: true,
      }),
    ).toContain(
      'Later steps only run if these conditions are met. The mock data from step 1 meets them.',
    )
  })
})

describe('Repeat message', () => {
  const items = { items: `{{step.${TILE_STEP_ID}.data}}` }

  it.each([
    [1, 'Would repeat 1 time'],
    [3, 'Would repeat 3 times'],
  ])('counts %s items', (iterations, pill) => {
    expect(renderMessage('forEach', items, { iterations })).toBe(
      `${pill} Steps in this block repeat for each row or item from step 2: Find attendees. When you check them, they use the first one as test data.`,
    )
  })

  it('tells the user how to fix an empty list', () => {
    expect(renderMessage('forEach', items, { iterations: 0 })).toBe(
      'Would not repeat Steps in this block repeat for each row or item from step 2: Find attendees, but it found none. Update step 2 and check it again, then check this step.',
    )
  })

  it('cuts a long step name', () => {
    expect(
      renderMessage(
        'forEach',
        items,
        { iterations: 3 },
        { stepName: 'a'.repeat(64) },
      ),
    ).toContain(`from step 2: ${'a'.repeat(59)}….`)
  })

  it('renders nothing when the source step is gone', () => {
    expect(
      renderMessage(
        'forEach',
        { items: '{{step.33333333-3333-4333-8333-333333333333.data}}' },
        { iterations: 3 },
      ),
    ).toBe('')
  })
})
