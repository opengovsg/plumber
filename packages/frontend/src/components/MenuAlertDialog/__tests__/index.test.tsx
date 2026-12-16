// @vitest-environment jsdom
import { createRef } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import ThemeProvider from '@/components/ThemeProvider'

import MenuAlertDialog from '..'

let root: Root | undefined
const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

afterEach(() => {
  root?.unmount()
  root = undefined
  document.body.innerHTML = ''
})

describe('MenuAlertDialog', () => {
  it('puts the capture attributes on the dialog buttons', async () => {
    const container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    flushSync(() =>
      root?.render(
        <ThemeProvider>
          <MenuAlertDialog
            isDialogOpen
            cancelRef={createRef<HTMLButtonElement>()}
            onDialogClose={() => undefined}
            dialogHeader="Step"
            dialogType="delete"
            onClick={() => undefined}
            isLoading={false}
            captureAttributes={{
              'data-ph-capture-attribute-step_id': 'step-2',
            }}
          />
        </ThemeProvider>,
      ),
    )
    await tick()

    const buttons = Array.from(document.querySelectorAll('button'))
    expect(buttons.map((button) => button.textContent)).toStrictEqual(
      expect.arrayContaining(['Cancel', 'Delete']),
    )

    for (const button of buttons) {
      expect(
        button
          .closest('[data-ph-capture-attribute-step_id]')
          ?.getAttribute('data-ph-capture-attribute-step_id'),
      ).toBe('step-2')
    }
  })
})
