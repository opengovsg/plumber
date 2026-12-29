// @vitest-environment jsdom
import { MockedProvider, type MockedResponse } from '@apollo/client/testing'
import { Modal } from '@chakra-ui/react'
import { ThemeProvider } from '@opengovsg/design-system-react'
import type { IApp, ITrigger } from '@plumber/types'
import type { ContextType } from 'react'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { GET_APP_CONNECTIONS } from '@/graphql/queries/get-app-connections'

import ChooseAndAddConnection from '..'
import { FlowStepConfigurationContext } from '../../FlowStepConfigurationContext'

vi.mock('@/contexts/Editor', async () => {
  const { createContext } = await import('react')

  return {
    EditorContext: createContext({
      flow: { id: 'flow-1' },
      flowId: 'flow-1',
      readOnly: false,
    }),
  }
})

vi.mock('posthog-js/react', () => ({ usePostHog: () => ({}) }))

vi.mock('../ConnectionHeader', () => ({ default: () => null }))

vi.mock('../ChooseConnectionDropdown', () => ({
  default: () => <div data-test="connection-dropdown" />,
}))

vi.mock('@opengovsg/design-system-react', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@opengovsg/design-system-react')>()),
  ModalCloseButton: () => null,
}))

const slackApp = {
  key: 'slack',
  name: 'Slack',
  auth: { connectionType: 'user-added' },
} as unknown as IApp

const request = {
  query: GET_APP_CONNECTIONS,
  variables: { key: 'slack', flowId: 'flow-1' },
}

const failedFetch: MockedResponse = {
  request,
  error: new Error('Network error'),
}

const nonEmptyFetch: MockedResponse = {
  request,
  result: {
    data: {
      getApp: {
        key: 'slack',
        auth: { supportsConnectionEdit: false },
        connections: [
          {
            id: 'connection-1',
            key: 'slack',
            verified: true,
            generation: null,
            flowCount: 1,
            editableLabel: null,
            environment: null,
            formattedData: { screenName: 'Workspace', env: null },
            description: null,
            createdAt: '0',
            updatedAt: '0',
          },
        ],
      },
    },
  },
}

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

const flushQueries = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })

const query = (dataTest: string) =>
  document.querySelector(`[data-test="${dataTest}"]`)

function render(mocks: MockedResponse[]) {
  const context = {
    modalState: {
      currentScreen: 'choose-connection',
      selectedApp: slackApp,
      selectedEvent: { key: 'newMessage' } as ITrigger,
      selectedConnectionId: '',
    },
    patchModalState: vi.fn(),
  } as unknown as ContextType<typeof FlowStepConfigurationContext>

  act(() => {
    root.render(
      <ThemeProvider>
        <MockedProvider mocks={mocks} addTypename={false}>
          <Modal isOpen onClose={vi.fn()}>
            <FlowStepConfigurationContext.Provider value={context}>
              <ChooseAndAddConnection onClose={vi.fn()} />
            </FlowStepConfigurationContext.Provider>
          </Modal>
        </MockedProvider>
      </ThemeProvider>,
    )
  })
}

describe('ChooseConnection', () => {
  it('offers Retry instead of the empty state when the fetch fails', async () => {
    render([failedFetch, nonEmptyFetch])
    await flushQueries()

    expect(query('retry-connections-button')).not.toBeNull()
    expect(query('set-up-connection-button')).toBeNull()

    await act(async () => {
      ;(query('retry-connections-button') as HTMLButtonElement).click()
    })
    await flushQueries()

    expect(query('connection-dropdown')).not.toBeNull()
    expect(query('retry-connections-button')).toBeNull()
    expect(query('set-up-connection-button')).toBeNull()
  })
})
