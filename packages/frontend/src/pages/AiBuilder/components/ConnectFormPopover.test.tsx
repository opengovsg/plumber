import { fromPartial } from '@total-typescript/shoehorn'
// @vitest-environment jsdom
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'

import ThemeProvider from '@/components/ThemeProvider'

import ConnectFormPopover from './ConnectFormPopover'

const WORKSHOP_LABEL = '654ab1234abc1a012345f1e0 - Workshop Registration'
const LEAVE_LABEL = '654ab1234abc1a012345f1e1 - Leave Application'
const WORKSHOP_ID = 'conn-workshop'
const LEAVE_ID = 'conn-leave'

const CONNECTIONS = [
  { name: WORKSHOP_LABEL, value: WORKSHOP_ID },
  { name: LEAVE_LABEL, value: LEAVE_ID },
]

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
let onSelectExisting: Mock<(label: string, connectionId: string) => void>
let onAddNewForm: Mock<() => void>

const flushMacrotask = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 2))

const waitFor = async (
  predicate: () => boolean,
  attempts = 80,
): Promise<void> => {
  for (let i = 0; i < attempts && !predicate(); i++) {
    await flushMacrotask()
  }

  expect(predicate()).toBe(true)
}

const stubMatchMedia = (): void => {
  window.matchMedia = fromPartial<typeof window.matchMedia>(
    (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }),
  )
}

const renderPopover = async (): Promise<void> => {
  await act(async () => {
    root.render(
      <ThemeProvider>
        <ConnectFormPopover
          isStreaming={false}
          onSelectExisting={onSelectExisting}
          onAddNewForm={onAddNewForm}
        />
      </ThemeProvider>,
    )
  })
}

const openPopover = async (): Promise<void> => {
  const trigger = document.body.querySelector(
    'button',
  ) as HTMLButtonElement | null

  expect(trigger?.textContent).toContain('Connect your form')
  await act(async () => {
    trigger?.click()
  })
  await waitFor(() => document.body.querySelector('input') !== null)
}

const searchInput = (): HTMLInputElement =>
  document.body.querySelector('input') as HTMLInputElement

const typeSearch = async (value: string): Promise<void> => {
  const input = searchInput()
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )?.set

    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
}

const optionLabels = (): string[] =>
  [...document.body.querySelectorAll('button')]
    .map((el) => el.textContent?.trim() ?? '')
    .filter(
      (text) =>
        text !== 'Connect your form' &&
        text !== 'Add a new form' &&
        text.length > 0,
    )

describe('ConnectFormPopover search', () => {
  beforeEach(() => {
    stubMatchMedia()
    onSelectExisting = vi.fn<(label: string, connectionId: string) => void>()
    onAddNewForm = vi.fn<() => void>()
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ data: CONNECTIONS }),
      }),
    )
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
  })

  afterEach(() => {
    root.unmount()
    container.remove()
    vi.unstubAllGlobals()
  })

  it('filters form names case-insensitively and ignores the form-id prefix', async () => {
    await renderPopover()
    await openPopover()

    await typeSearch('workshop')
    expect(optionLabels()).toStrictEqual(['Workshop Registration'])

    await typeSearch('LEAVE')
    expect(optionLabels()).toStrictEqual(['Leave Application'])

    await typeSearch('654ab1234abc1a012345f1e0')
    expect(document.body.textContent).toContain('No matching forms')
    expect(optionLabels()).toStrictEqual([])
  })

  it('shows an empty-state message when no form names match', async () => {
    await renderPopover()
    await openPopover()

    await typeSearch('zzz-not-a-form')
    expect(document.body.textContent).toContain('No matching forms')
    expect(optionLabels()).toStrictEqual([])
    expect(document.body.textContent).toContain('Add a new form')
  })

  it('keeps the connection identifier when selecting a filtered option', async () => {
    await renderPopover()
    await openPopover()

    await typeSearch('workshop')

    const matching = [...document.body.querySelectorAll('button')].find(
      (el) => el.textContent?.trim() === 'Workshop Registration',
    )

    expect(matching).toBeTruthy()

    await act(async () => {
      matching?.click()
    })

    expect(onSelectExisting).toHaveBeenCalledOnce()
    expect(onSelectExisting).toHaveBeenCalledWith(WORKSHOP_LABEL, WORKSHOP_ID)
  })

  it('focuses the search field once options have loaded', async () => {
    await renderPopover()
    await openPopover()
    await waitFor(() => document.activeElement === searchInput())
  })

  it('clears the search query when the popover closes and when it opens again', async () => {
    await renderPopover()
    await openPopover()

    await typeSearch('workshop')
    expect(searchInput().value).toBe('workshop')
    expect(optionLabels()).toStrictEqual(['Workshop Registration'])

    const addNew = [...document.body.querySelectorAll('button')].find(
      (el) => el.textContent?.trim() === 'Add a new form',
    )

    expect(addNew).toBeTruthy()
    await act(async () => {
      addNew?.click()
    })
    await waitFor(() => document.body.querySelector('input') === null)
    expect(onAddNewForm).toHaveBeenCalled()

    await openPopover()
    expect(searchInput().value).toBe('')
    expect(optionLabels()).toStrictEqual([
      'Workshop Registration',
      'Leave Application',
    ])
  })
})
