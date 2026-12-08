import { ThemeProvider } from '@opengovsg/design-system-react'
// Rule: Reconnect is enabled only on the first MRF trigger and disabled on subsequent sub-trigger steps.
// @vitest-environment jsdom
import type { IApp } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import type { ContextType } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EditorContext } from '@/contexts/Editor'
import type { EditorFlow } from '@/graphql/editor-flow'
import {
  FORMSG_APP_KEY,
  FORMSG_TRIGGER_KEY,
  MRF_ACTION_KEY,
} from '@/helpers/formsg'
import { buildEditorStep } from '@/test/build-editor-step'

import ChooseConnectionSubstep from './index'

vi.mock(import('@/contexts/Editor'), async () => {
  const { createContext } = await import('react')

  return { EditorContext: createContext({}) }
})

vi.mock(import('@/hooks/useAuthentication'), () => ({
  default: () => ({ currentUser: { email: 'owner@example.com' } }),
}))

vi.mock(import('@apollo/client'), async (importOriginal) => ({
  ...(await importOriginal<typeof import('@apollo/client')>()),
  useQuery: () => ({
    loading: false,
    data: {
      testConnection: {
        connectionVerified: true,
        registrationVerified: true,
      },
    },
  }),
}))

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addListener: vi.fn(),
    removeListener: vi.fn(),
  })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

describe('MRF connection editing', () => {
  it.each([
    {
      label: 'first MRF trigger',
      key: FORMSG_TRIGGER_KEY,
      type: 'trigger',
      position: 1,
      disabled: false,
    },
    {
      label: 'MRF sub-trigger',
      key: MRF_ACTION_KEY,
      type: 'action',
      position: 2,
      disabled: true,
    },
  ] as const)('$label', async ({ key, type, position, disabled }) => {
    const onReconnect = vi.fn<() => void>()

    const step = buildEditorStep({
      id: `step-${position}`,
      appKey: FORMSG_APP_KEY,
      key,
      type,
      position,
      flowId: 'flow',
      status: 'completed',
      parameters: { mrf: {} },
      connection: {
        id: 'connection',
        verified: null,
        generation: null,
        createdAt: null,
        formattedData: {
          screenName: '654ab1234abc1a012345f1e0 - Leave application',
          env: null,
        },
        environment: null,
      },
    })

    await act(async () => {
      root.render(
        <ThemeProvider>
          <EditorContext.Provider
            value={
              {
                readOnly: false,
                flow: fromPartial<EditorFlow>({ role: 'owner' }),
              } as ContextType<typeof EditorContext>
            }
          >
            <ChooseConnectionSubstep
              step={step}
              application={{ key: FORMSG_APP_KEY } as IApp}
              onReconnect={onReconnect}
            />
          </EditorContext.Provider>
        </ThemeProvider>,
      )
    })

    const button = container.querySelector('button')
    expect(button?.textContent).toContain('Reconnect')
    expect(button?.disabled).toBe(disabled)
    act(() => button?.click())
    expect(onReconnect).toHaveBeenCalledTimes(disabled ? 0 : 1)

    const tooltipTrigger = button?.parentElement
    expect(tooltipTrigger?.tabIndex).toBe(disabled ? 0 : -1)
    await act(async () => {
      tooltipTrigger?.focus()
      await new Promise((resolve) => setTimeout(resolve, 50))
    })
    const tooltip = document.querySelector('[role="tooltip"]')

    if (disabled) {
      expect(tooltip?.textContent).toContain(
        'Reconnect or change the form at step 1',
      )
    } else {
      expect(tooltip).toBeNull()
    }
  })
})
