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
  const Message = getExtension(
    'postman',
    'sendTransactionalEmail',
  )?.CheckStepMessage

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

describe('Postman check step message', () => {
  it.each([
    [['a@example.com'], undefined, 'a@example.com. Check that inbox'],
    [
      ['a@example.com', 'b@example.com'],
      undefined,
      'a@example.com and 1 other. Check those inboxes',
    ],
    [
      ['a@example.com'],
      ['b@example.com', 'c@example.com'],
      'a@example.com and 2 others. Check those inboxes',
    ],
    [['a@example.com'], ['A@example.com'], 'a@example.com. Check that inbox'],
  ])(
    'counts the recipients %j and the CCs %j once each',
    (recipient, cc, text) => {
      expect(renderMessage({}, { recipient, ...(cc && { cc }) })).toBe(
        `Plumber sent a test email to ${text} to see how it looks.`,
      )
    },
  )

  it('shows nothing when there is no recipient', () => {
    expect(renderMessage({}, { recipient: [] })).toBe('')
    expect(renderMessage({}, null)).toBe('')
  })
})
