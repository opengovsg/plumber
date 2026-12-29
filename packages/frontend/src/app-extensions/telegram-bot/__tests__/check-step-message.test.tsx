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
  const Message = getExtension('telegram-bot', 'sendMessage')?.CheckStepMessage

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

describe('Telegram check step message', () => {
  it.each([
    [{ type: 'group', title: 'Ops team' }, 'the Telegram group Ops team'],
    [{ type: 'supergroup', title: 'Ops team' }, 'the Telegram group Ops team'],
    [{ type: 'channel', title: 'News' }, 'the Telegram channel News'],
    [
      { type: 'private', first_name: 'Mei', username: 'mei_l' },
      'Mei on Telegram',
    ],
    [{ type: 'private', username: 'mei_l' }, 'mei_l on Telegram'],
    [{ type: 'private' }, 'your Telegram chat'],
    [{ type: 'unknown', title: 'Ops' }, 'your Telegram chat'],
    [undefined, 'your Telegram chat'],
  ])('names the chat %j', (chat, name) => {
    expect(
      renderMessage({}, { ok: true, result: { ...(chat && { chat }) } }),
    ).toBe(
      `Plumber sent a test message to ${name}. Check the chat to see how it looks.`,
    )
  })

  it('shows nothing when it cannot read the result', () => {
    expect(renderMessage({}, null)).toBe('')
  })
})
