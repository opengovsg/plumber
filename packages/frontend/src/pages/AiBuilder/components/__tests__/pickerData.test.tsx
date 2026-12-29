// @vitest-environment jsdom
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type Mock,
} from 'vitest'

import { useFormOptions } from '../pickerData'

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>
let latest: ReturnType<typeof useFormOptions>

const Probe = ({ isActive }: { isActive: boolean }) => {
  latest = useFormOptions(isActive)

  return null
}

const render = async (isActive: boolean): Promise<void> => {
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
    const fetchMock = vi.fn<
      (url: string, init: RequestInit) => Promise<unknown>
    >((_url: string, init: RequestInit) => {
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
    expect(latest).toStrictEqual({
      forms: [{ name: 'Leave form', value: 'c-1' }],
      isLoaded: true,
      isError: false,
    })
  })

  it('shows an error after a failed load and retries when the picker reopens', async () => {
    const fetchMock: Mock<() => Promise<unknown>> = vi.fn<
      () => Promise<unknown>
    >(async () =>
      fetchMock.mock.calls.length === 1
        ? { ok: false, status: 502, json: async () => ({}) }
        : {
            ok: true,
            json: async () => ({
              data: [{ name: 'Leave form', value: 'c-1' }],
            }),
          },
    )

    vi.stubGlobal('fetch', fetchMock)

    await render(true)
    expect(latest).toStrictEqual({ forms: [], isLoaded: false, isError: true })

    await render(false)
    await render(true)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(latest.isLoaded).toBe(true)
    expect(latest.forms).toStrictEqual([{ name: 'Leave form', value: 'c-1' }])
  })

  it('treats a response with the wrong shape as a failed load', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<() => Promise<unknown>>(async () => ({
        ok: true,
        json: async () => ({ data: 'oops' }),
      })),
    )

    await render(true)

    expect(latest).toStrictEqual({ forms: [], isLoaded: false, isError: true })
  })
})
