// @vitest-environment jsdom
import type { IExecutionStep, IStep } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import type { ComponentProps } from 'react'
import { useState } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { FormProvider, useForm } from 'react-hook-form'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'

import ThemeProvider from '@/components/ThemeProvider'
import { EditorContext } from '@/contexts/Editor'
import type { Variable } from '@/helpers/variables'

import FlowStepTestController from '..'

// The real list is virtualised, so jsdom's zero-height layout renders no rows.
vi.mock('@/components/VariablesList', () => ({
  default: ({ variables }: { variables: Variable[] }) => (
    <ul>
      {variables.map(({ name }) => (
        <li key={name}>{name}</li>
      ))}
    </ul>
  ),
}))

type EditorValue = ComponentProps<typeof EditorContext.Provider>['value']

let root: Root | undefined

beforeAll(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
})

afterEach(() => {
  root?.unmount()
  root = undefined
  document.body.innerHTML = ''
})

const LIST = '{{step.11111111-1111-4111-8111-111111111111.fields.abc.answer}}'

const conditionParameters = {
  conditions: [
    { rows: [{ field: 'Yes', is: 'is', condition: 'equals', text: 'Yes' }] },
  ],
}

const tableOf = (rowCount: number): string =>
  JSON.stringify({
    rows: Array.from({ length: rowCount }, () => ({ data: { a: 'x' } })),
    columns: [{ id: 'a', name: 'Name', value: 'x' }],
    inputSource: 'formsg-table',
  })

interface HarnessProps {
  stepKey: string
  dataOut: IExecutionStep['dataOut']
  parameters?: IStep['parameters']
  dataIn?: IExecutionStep['dataIn']
  status?: IExecutionStep['status']
  isDirty?: boolean
  isTestExecuting?: boolean
  currentRowCount?: number
}

const Harness = ({
  stepKey,
  dataOut,
  parameters = conditionParameters,
  dataIn = parameters,
  status = 'success',
  isDirty = false,
  isTestExecuting = false,
  currentRowCount = 0,
}: HarnessProps) => {
  const [isOpen, setIsOpen] = useState(false)

  const sourceStep = fromPartial<IStep>({
    id: '11111111-1111-4111-8111-111111111111',
    appKey: 'formsg',
    type: 'trigger',
    position: 1,
    config: {},
  })

  const step = fromPartial<IStep>({
    id: 'step-2',
    appKey: 'toolbox',
    key: stepKey,
    type: 'action',
    status: 'completed',
    position: 2,
    config: {},
    parameters,
  })

  const executionStep = fromPartial<IExecutionStep>({
    stepId: step.id,
    step,
    appKey: step.appKey,
    key: step.key,
    status,
    dataIn,
    dataOut,
    metadata: {},
  })

  const form = useForm({ defaultValues: { parameters } })

  return (
    <ThemeProvider>
      <EditorContext.Provider
        value={fromPartial<EditorValue>({
          allApps: [],
          flow: { steps: [sourceStep, step] },
          currentTestExecutionStep: executionStep,
          testExecutionSteps: [executionStep],
          varInfoMap: new Map([
            [
              LIST,
              {
                label: 'List',
                testRunValue: '',
                table: {
                  columns: [{ id: 'a', name: 'Name' }],
                  rows: Array.from({ length: currentRowCount }, () => ({})),
                },
              },
            ],
            [
              LIST.replace('answer}}', 'answerArray.0.0}}'),
              { label: 'Row 1 Name', testRunValue: '' },
            ],
          ]),
          readOnly: false,
          isTestExecuting,
        })}
      >
        <FormProvider {...form}>
          <FlowStepTestController
            step={step}
            isDirty={isDirty}
            isSaving={false}
            isTestResultOpen={isOpen}
            isValid
            hasDeletedVars={false}
            handleSave={() => undefined}
            handleSaveAndTest={() => undefined}
            onTestResultOpen={() => setIsOpen(true)}
            onTestResultClose={() => setIsOpen(false)}
          />
        </FormProvider>
      </EditorContext.Provider>
    </ThemeProvider>
  )
}

const render = (props: HarnessProps): HTMLElement => {
  const container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  flushSync(() => root?.render(<Harness {...props} />))

  return container
}

const isPanelOpen = (container: HTMLElement): boolean => {
  const panel = container.querySelector<HTMLElement>('.chakra-collapse')

  // jsdom does not lay the panel out, so its height never settles.
  return panel?.style.opacity === '1'
}

const toggleHeader = (container: HTMLElement): void => {
  const header = [...container.querySelectorAll('button')].find((button) =>
    button.textContent?.includes('Step was set up successfully!'),
  )

  if (!header) {
    throw new Error('The result header is not a button')
  }

  flushSync(() => header.click())
}

describe('FlowStepTestController guiding message', () => {
  it.each([
    [true, 'Would run this branch'],
    [false, 'Would skip this branch'],
  ])(
    'opens to the message for an If result of %s',
    async (isConditionMet, pill) => {
      const container = render({
        stepKey: 'ifThen',
        dataOut: { isConditionMet },
      })

      expect(isPanelOpen(container)).toBe(false)

      toggleHeader(container)
      await vi.waitFor(() => expect(isPanelOpen(container)).toBe(true))
      expect(container.textContent).toContain(pill)
      expect(container.textContent).not.toContain('isConditionMet')

      toggleHeader(container)
      await vi.waitFor(() => expect(isPanelOpen(container)).toBe(false))
    },
  )

  it('keeps the output values below the message for other steps', () => {
    const text =
      render({ stepKey: 'onlyContinueIf', dataOut: { result: true } })
        .textContent ?? ''

    expect(text).toContain('Would continue to later steps')
    expect(text.indexOf('step.step-2.result')).toBeGreaterThan(
      text.indexOf('Would continue to later steps'),
    )
  })

  it.each<[string, Partial<HarnessProps>, string]>([
    ['there are unsaved edits', { isDirty: true }, 'Previous result'],
    [
      'the parameters changed since the check',
      { dataIn: { conditions: [] } },
      'Previous result',
    ],
    ['the check failed', { status: 'failure' }, 'Failed to set up step'],
    ['a check is running', { isTestExecuting: true }, 'Checking step...'],
  ])('hides the message when %s', (_, props, header) => {
    const container = render({
      stepKey: 'onlyContinueIf',
      dataOut: { result: true },
      ...props,
    })

    expect(container.textContent).toContain(header)
    expect(container.textContent).not.toContain('Would continue')
  })

  it('shows the repeat count while the list is unchanged', () => {
    const container = render({
      stepKey: 'forEach',
      parameters: { items: LIST },
      dataIn: { items: tableOf(3) },
      dataOut: { iterations: 3 },
      currentRowCount: 3,
    })

    expect(container.textContent).toContain('Would repeat 3 times')
    expect(container.textContent).not.toContain('This for-each action')
  })

  it.each([
    [0, 3],
    [3, 1],
  ])(
    'keeps the old note when a form table went from %s to %s rows',
    (checkedRowCount, currentRowCount) => {
      const container = render({
        stepKey: 'forEach',
        parameters: { items: LIST },
        dataIn: { items: tableOf(checkedRowCount) },
        dataOut: { iterations: checkedRowCount },
        currentRowCount,
      })

      expect(container.textContent).toContain('Step was set up successfully!')
      expect(container.textContent).toContain('This for-each action')
      expect(container.textContent).not.toContain('repeat')
    },
  )
})
