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
  const Message = getExtension('custom-api', 'httpRequest')?.CheckStepMessage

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

describe('Custom API check step message', () => {
  it.each([
    ['https://api.example.gov.sg/claims', 'api.example.gov.sg/claims'],
    ['https://api.example.gov.sg', 'api.example.gov.sg'],
    [
      'https://user:secret@api.example.gov.sg:8443/claims?key=secret#secret',
      'api.example.gov.sg:8443/claims',
    ],
    ['https://example.com//claims//1', 'example.com/claims//1'],
    ['https://example.com//', 'example.com'],
    ['not a url?key=secret', 'your API'],
  ])('shows only the host and path of %s', (url, shown) => {
    expect(
      renderMessage({ method: 'POST', url }, { data: { id: 1, b: 2 } }),
    ).toBe(
      `Plumber sent a test POST request to ${shown} and received 2 fields from the API.`,
    )
  })

  it.each([
    [{ id: 1 }, '1 field'],
    [{}, '0 fields'],
    [[1, 2], 'a response'],
    ['OK', 'a response'],
    ['', 'a response'],
    [null, 'a response'],
  ])('describes the response %j', (data, text) => {
    expect(
      renderMessage({ method: 'GET', url: 'https://example.com/a' }, { data }),
    ).toBe(
      `Plumber sent a test GET request to example.com/a and received ${text} from the API.`,
    )
  })

  it.each([undefined, null, ''])('calls the method %j GET', (method) => {
    expect(
      renderMessage(
        {
          url: 'https://example.com/a',
          ...(method !== undefined && { method }),
        },
        { data: { id: 1 } },
      ),
    ).toContain('Plumber sent a test GET request to')
  })

  it('shows nothing when it cannot read the result', () => {
    expect(
      renderMessage({ method: 'GET', url: 'https://example.com' }, null),
    ).toBe('')
  })
})
