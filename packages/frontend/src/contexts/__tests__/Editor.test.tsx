// @vitest-environment jsdom
import { MockedProvider } from '@apollo/client/testing'
import { fromPartial } from '@total-typescript/shoehorn'
import { useContext, useEffect } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ThemeProvider from '@/components/ThemeProvider'
import type { EditorFlow } from '@/graphql/editor-flow'
import { addEditorEventContext } from '@/helpers/editor-event-context'
import { buildEditorStep } from '@/test/build-editor-step'

import { EditorContext, EditorProvider } from '../Editor'

vi.mock('@/hooks/useApps', () => ({
  useApps: () => ({ data: [], loading: false, error: null }),
}))

const STEP = buildEditorStep({
  id: 'step-1',
  appKey: 'postman',
  key: 'sendTransactionalEmail',
})
const FLOW_ID = '11111111-1111-4111-8111-111111111111'
const FLOW = fromPartial<EditorFlow>({
  id: FLOW_ID,
  role: 'owner',
  steps: [STEP],
})

const OpenStepDrawer = () => {
  const { setCurrentStepId, onDrawerOpen } = useContext(EditorContext)
  useEffect(() => {
    setCurrentStepId(STEP.id)
    onDrawerOpen()
  }, [setCurrentStepId, onDrawerOpen])

  return null
}

const eventProperties = () => {
  const { $pathname: _pathname, ...rest } =
    addEditorEventContext({
      uuid: 'uuid-1',
      event: 'click',
      properties: { $pathname: `/editor/${FLOW_ID}` },
    })?.properties ?? {}

  return rest
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
  // Chakra's media query hooks need it, jsdom has no stub.
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  container.remove()
})

describe('EditorProvider event context', () => {
  it('tags events with the pipe and open step, and clears them on unmount', () => {
    act(() => {
      root.render(
        <ThemeProvider>
          <MockedProvider mocks={[]} addTypename={false}>
            <EditorProvider
              flow={FLOW}
              shouldWarnOnLeave={false}
              setShouldWarnOnLeave={() => undefined}
            >
              <OpenStepDrawer />
            </EditorProvider>
          </MockedProvider>
        </ThemeProvider>,
      )
    })

    expect(eventProperties()).toStrictEqual({
      flow_id: FLOW_ID,
      step_id: 'step-1',
      step_app_key: 'postman',
      step_action_key: 'sendTransactionalEmail',
    })

    act(() => {
      root.unmount()
    })

    // The URL still names the pipe, but the drawer step is gone.
    expect(eventProperties()).toStrictEqual({ flow_id: FLOW_ID })
  })
})
