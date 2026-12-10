// @vitest-environment jsdom
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useFormOptions } from '../pickerData'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
let latest: ReturnType<typeof useFormOptions>

function Probe({ isActive }: { isActive: boolean }) {
  latest = useFormOptions(isActive)
  return null
}

async function render(isActive: boolean): Promise<void> {
  await act(async () => {
    root.render(<Probe isActive={isActive} />)
  })
}

describe('useFormOptions', () => {
  beforeEach(() => {
    container = document.createElement('div')
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  })

  it('loads again when the picker reopens after closing mid-request', async () => {
    const fetchMock = vi.fn((_url: string, init: RequestInit) => {
      if (fetchMock.mock.calls.length === 1) {
        return new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          )
        })
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({ data: [{ name: 'Leave form', value: 'c-1' }] }),
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    await render(true)
    await render(false)
    expect(latest.isLoaded).toBe(false)

    await render(true)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(latest).toEqual({
      forms: [{ name: 'Leave form', value: 'c-1' }],
      isLoaded: true,
    })
  })
})
