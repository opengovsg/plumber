// @vitest-environment jsdom
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'

import ThemeProvider from '@/components/ThemeProvider'

import { useSelectContext } from '../SelectContext'
import { SingleSelectProvider } from '../SingleSelectProvider'
import type { ComboboxItem } from '../types'
import { itemToLabelString, itemToValue } from '../utils/itemUtils'

const Probe = (): React.JSX.Element => {
  const { getInputProps, items } = useSelectContext()
  return (
    <>
      <input {...getInputProps()} />
      <ul>
        {items.map((item) => (
          <li key={itemToValue(item)}>{itemToLabelString(item)}</li>
        ))}
      </ul>
    </>
  )
}

const ITEMS: ComboboxItem[] = [
  { value: 'dd/LL/yyyy', label: 'DD/MM/YYYY' },
  { value: 'HH:mm', label: 'HH:mm' },
]

describe(SingleSelectProvider, () => {
  let root: Root | undefined

  const renderSelect = (items: ComboboxItem[]): void => {
    root?.render(
      <ThemeProvider>
        <SingleSelectProvider
          name="format"
          items={items}
          value=""
          onChange={() => undefined}
        >
          <Probe />
        </SingleSelectProvider>
      </ThemeProvider>,
    )
  }

  const typeInto = (input: HTMLInputElement, text: string): void => {
    const descriptor = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value',
    )
    descriptor?.set?.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }

  const shownLabels = (): string[] =>
    Array.from(document.querySelectorAll('li'), (li) => li.textContent ?? '')

  const tick = () => new Promise((resolve) => setTimeout(resolve, 5))

  afterEach(() => {
    root?.unmount()
    root = undefined
    document.body.replaceChildren()
  })

  it('keeps the typed filter when the items change', async () => {
    const container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    flushSync(() => renderSelect(ITEMS))
    await tick()

    const input = document.querySelector('input')
    if (!input) {
      throw new Error('The input did not render')
    }
    typeInto(input, 'HH')
    await tick()
    expect(shownLabels()).toStrictEqual(['HH:mm'])

    // A late suggestion reorders the same options.
    flushSync(() => renderSelect(ITEMS.toReversed()))
    await tick()

    expect(shownLabels()).toStrictEqual(['HH:mm'])
  })
})
