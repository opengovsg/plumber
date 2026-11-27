// @vitest-environment jsdom
import { useEffect } from 'react'
import type { Root } from 'react-dom/client'
import { createRoot } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { SurveyProvider, useSurvey } from '../SurveyProvider'

const auth = vi.hoisted(() => ({
  currentUser: undefined as { id: string; createdAt: string } | undefined,
}))

vi.mock(import('@/hooks/useAuthentication'), () => ({
  default: () => ({ currentUser: auth.currentUser }),
}))

vi.mock(import('@/posthog'), () => ({
  default: {
    capture: vi.fn<(typeof import('@/posthog'))['default']['capture']>(),
  },
  isPostHogConfigured: false,
}))

vi.mock(import('@opengovsg/confetti'), () => ({
  useRespondentState: () => ({ lastRespondedAt: null, lastDismissedAt: null }),
}))

// Renders the metadata Confetti would send, so tests can read the pipe id.
vi.mock(import('@opengovsg/confetti/static'), () => ({
  PopoverConfetti: ({ metadata }: { metadata: Record<string, string> }) => (
    <div data-testid="popover" data-pipe-id={metadata.pipe_id ?? ''} />
  ),
}))

const LONG_AGO = String(Date.UTC(2020, 0, 1))

const probe: { requestSurvey?: ReturnType<typeof useSurvey>['requestSurvey'] } =
  {}

const Probe = () => {
  const { requestSurvey } = useSurvey()
  useEffect(() => {
    probe.requestSurvey = requestSurvey
  }, [requestSurvey])

  return null
}

let container: HTMLDivElement
let root: Root

const render = () => {
  act(() => {
    root.render(
      <SurveyProvider>
        <Probe />
      </SurveyProvider>,
    )
  })
}

const publish = (pipeId: string) => {
  act(() => {
    probe.requestSurvey?.({
      isPausePoint: false,
      seqCandidate: { flow: 'pipe', type: 'completion', pipeId },
    })
  })
}

const shownPipeIds = (): string[] =>
  [...container.querySelectorAll('[data-testid="popover"]')].map(
    (el) => el.dataset.pipeId ?? '',
  )

beforeEach(() => {
  ;(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
  localStorage.clear()
  sessionStorage.clear()
  auth.currentUser = { id: 'user-a', createdAt: LONG_AGO }
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  render()
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

describe(SurveyProvider, () => {
  it('replaces an unanswered publish SEQ with the next publish', () => {
    publish('pipe-a')
    publish('pipe-b')

    expect(shownPipeIds()).toStrictEqual(['pipe-b'])
  })

  it('drops an open survey when another user logs in', () => {
    publish('pipe-a')
    expect(shownPipeIds()).toStrictEqual(['pipe-a'])

    auth.currentUser = undefined
    render()
    auth.currentUser = { id: 'user-b', createdAt: LONG_AGO }
    render()

    expect(shownPipeIds()).toStrictEqual([])
  })
})
