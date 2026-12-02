// @vitest-environment jsdom
import { MockedProvider } from '@apollo/client/testing'
import type { IFlow, IStep } from '@plumber/types'
import { useContext, useEffect } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import ThemeProvider from '@/components/ThemeProvider'
import { addEditorEventContext } from '@/helpers/editor-event-context'

import { EditorContext, EditorProvider } from '../Editor'

vi.mock('@/hooks/useApps', () => ({
  useApps: () => ({ data: [], loading: false, error: null }),
}))

const STEP = {
  id: 'step-1',
  appKey: 'postman',
  key: 'sendTransactionalEmail',
} as IStep
const FLOW = { id: 'flow-1', role: 'owner', steps: [STEP] } as IFlow

function OpenStepDrawer() {
  const { setCurrentStepId, onDrawerOpen } = useContext(EditorContext)
  useEffect(() => {
    setCurrentStepId(STEP.id)
    onDrawerOpen()
  }, [setCurrentStepId, onDrawerOpen])
  return null
}

function eventProperties() {
  return (
    addEditorEventContext({ uuid: 'uuid-1', event: 'click', properties: {} })
      ?.properties ?? {}
  )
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

    expect(eventProperties()).toEqual({
      flow_id: 'flow-1',
      step_id: 'step-1',
      step_app_key: 'postman',
      step_action_key: 'sendTransactionalEmail',
    })

    act(() => {
      root.unmount()
    })

    expect(eventProperties()).toEqual({})
  })
})
