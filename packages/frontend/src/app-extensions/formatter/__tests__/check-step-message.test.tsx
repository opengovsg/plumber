// @vitest-environment jsdom
import type { IExecutionStep, IJSONObject, IStep } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { getExtension } from '@/app-extensions'
import ThemeProvider from '@/components/ThemeProvider'

const renderMessage = (
  dataIn: IJSONObject,
  dataOut: IJSONObject | null,
): string => {
  const Message = getExtension('formatter', 'dateTime')?.CheckStepMessage

  if (!Message) {
    throw new Error('No message')
  }

  const container = document.createElement('div')

  container.innerHTML = renderToStaticMarkup(
    <ThemeProvider>
      <Message
        step={fromPartial<IStep>({})}
        executionStep={fromPartial<IExecutionStep>({ dataIn, dataOut })}
      />
    </ThemeProvider>,
  )

  return container.querySelector('p')?.textContent ?? ''
}

const formatParameters = (format: string, value = '2026-12-10') => ({
  transformId: 'formatDateTime',
  dateTimeFormat: 'yyyy-LL-dd',
  valueToTransform: value,
  formatDateTimeToFormat: format,
})

describe('Formatter check step message', () => {
  it('shows the date before and after', () => {
    expect(
      renderMessage(formatParameters('dd/LL/yyyy'), { result: '10/12/2026' }),
    ).toBe(
      'Plumber changed the test value 2026-12-10 to 10/12/2026. You can use this date in later steps.',
    )
  })

  it('calls a result without a date a time', () => {
    expect(
      renderMessage(formatParameters('hh:mm a'), { result: '09:30 am' }),
    ).toContain('You can use this time in later steps.')
  })

  it('does not say an unchanged value changed', () => {
    expect(
      renderMessage(formatParameters('yyyy-LL-dd'), { result: '2026-12-10' }),
    ).toBe(
      'The test value 2026-12-10 is already in this format. You can use this date in later steps.',
    )
  })

  it.each([
    [
      { ...formatParameters('dd/LL/yyyy'), transformId: 'addSubtractDateTime' },
      { result: '11/12/2026' },
    ],
    [
      { ...formatParameters('dd/LL/yyyy'), dateTimeFormat: 'now' },
      { result: '29/12/2026' },
    ],
    [formatParameters('dd/LL/yyyy'), null],
  ])('shows nothing for %j with the result %j', (dataIn, dataOut) => {
    expect(renderMessage(dataIn, dataOut)).toBe('')
  })
})
