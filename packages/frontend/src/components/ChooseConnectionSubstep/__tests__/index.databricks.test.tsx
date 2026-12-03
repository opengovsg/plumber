// @vitest-environment jsdom
import { ThemeProvider } from '@opengovsg/design-system-react'
import type { IApp, IJSONObject } from '@plumber/types'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import type { ContextType } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EditorContext } from '@/contexts/Editor'
import type { EditorFlow } from '@/graphql/editor-flow'
import { buildEditorStep } from '@/test/build-editor-step'

import { DATABRICKS_APP_KEY } from '../../FlowStepConfigurationModal/constants'
import ChooseConnectionSubstep from '../index'

const SCREEN_NAME = 'user_example_com'

const CONNECTION_ENV = JSON.stringify({
  hostname: 'example.cloud.databricks.com',
  catalog: 'main',
})

vi.mock('@/contexts/Editor', async () => {
  const { createContext } = await import('react')

  return { EditorContext: createContext({}) }
})

vi.mock('@/hooks/useAuthentication', () => ({
  default: () => ({ currentUser: { email: 'owner@example.com' } }),
}))

vi.mock('@apollo/client', async (importOriginal) => ({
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
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const connectedSentence = (): string => {
  const paragraph = container.querySelector('p')

  if (!paragraph) {
    return ''
  }

  const copy = paragraph.cloneNode(true) as HTMLElement
  copy.querySelectorAll('a').forEach((anchor) => {
    anchor.remove()
  })

  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim()
}

const renderDrawer = async (
  formattedData: IJSONObject,
  generation?: string | null,
): Promise<void> => {
  const step = buildEditorStep({
    id: 'step-1',
    appKey: DATABRICKS_APP_KEY,
    key: DATABRICKS_APP_KEY,
    flowId: 'flow',
    status: 'completed',
    connection: {
      id: 'connection',
      verified: null,
      generation: generation ?? null,
      createdAt: null,
      // Some cases pass a shape parseEditorFlow would reject.
      formattedData: fromAny(formattedData),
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
            application={{ key: DATABRICKS_APP_KEY } as IApp}
            onReconnect={vi.fn()}
          />
        </EditorContext.Provider>
      </ThemeProvider>,
    )
  })
}

describe('databricks explore link', () => {
  it('keeps a legacy label prefix out of the href', async () => {
    await renderDrawer({ screenName: SCREEN_NAME, env: CONNECTION_ENV })

    const anchor = container.querySelector('a')
    const href = anchor?.getAttribute('href') ?? ''

    expect(anchor).not.toBeNull()
    expect(href.endsWith(SCREEN_NAME)).toBe(true)
    expect(href.includes('DEPRECATED')).toBe(false)
    expect(connectedSentence()).toBe(`Connected to [DEPRECATED] ${SCREEN_NAME}`)
  })

  it('leaves a new connection unlabeled', async () => {
    await renderDrawer({ screenName: SCREEN_NAME, env: CONNECTION_ENV }, 'new')

    const href = container.querySelector('a')?.getAttribute('href') ?? ''

    expect(href.endsWith(SCREEN_NAME)).toBe(true)
    expect(href.includes('DEPRECATED')).toBe(false)
    expect(connectedSentence()).toBe(`Connected to ${SCREEN_NAME}`)
  })

  it.each([
    {
      name: 'screenName is omitted',
      formattedData: { env: CONNECTION_ENV },
      label: '[DEPRECATED] Unnamed',
    },
    {
      name: 'screenName is not a string',
      formattedData: { screenName: 1, env: CONNECTION_ENV },
      label: '[DEPRECATED] 1',
    },
  ])('renders no explore link when $name', async ({ formattedData, label }) => {
    await renderDrawer(formattedData)

    expect(container.querySelector('a')).toBeNull()
    expect(connectedSentence()).toBe(`Connected to ${label}`)
  })
})
