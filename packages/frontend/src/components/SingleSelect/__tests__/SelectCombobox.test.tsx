// @vitest-environment jsdom
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import ThemeProvider from '@/components/ThemeProvider'

import { SelectCombobox } from '../components/SelectCombobox'
import { SelectPopoverProvider } from '../components/SelectPopover'
import { SingleSelectProvider } from '../SingleSelectProvider'
import type { ComboboxItem } from '../types'

const ITEMS: ComboboxItem[] = [
  {
    value: 'running',
    label: (
      <span>
        Running <b>3</b>
      </span>
    ),
  },
  { value: 'dd/LL/yyyy', label: '25/03/2024' },
]

const selectedText = (): string =>
  document.querySelector('[aria-hidden] p')?.textContent ?? ''

describe(SelectCombobox, () => {
  let root: Root | undefined

  const renderSelected = (value: string, selectedLabelPrefix?: string) => {
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    flushSync(() =>
      root?.render(
        <ThemeProvider>
          <SingleSelectProvider
            name="select"
            items={ITEMS}
            value={value}
            onChange={() => {}}
            selectedLabelPrefix={selectedLabelPrefix}
          >
            <SelectPopoverProvider>
              <SelectCombobox />
            </SelectPopoverProvider>
          </SingleSelectProvider>
        </ThemeProvider>,
      ),
    )
  }

  afterEach(() => {
    root?.unmount()
    root = undefined
    document.body.replaceChildren()
  })

  it('renders a JSX label as elements', () => {
    renderSelected('running')
    expect(selectedText()).toBe('Running 3')
    expect(document.querySelector('[aria-hidden] b')?.textContent).toBe('3')
  })

  it('renders a JSX label after the prefix', () => {
    renderSelected('running', 'e.g. ')
    expect(selectedText()).toBe('e.g. Running 3')
  })

  it('puts the prefix before a text label', () => {
    renderSelected('dd/LL/yyyy', 'e.g. ')
    expect(selectedText()).toBe('e.g. 25/03/2024')
  })
})
