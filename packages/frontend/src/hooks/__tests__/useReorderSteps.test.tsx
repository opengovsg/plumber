// @vitest-environment jsdom
import { ApolloError } from '@apollo/client'
import type { GraphQLFormattedError } from 'graphql'
import { useEffect } from 'react'
import { createRoot, Root } from 'react-dom/client'
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  StepEnumType,
  type StepPositionInput,
} from '@/graphql/__generated__/graphql'

import useReorderSteps from '../useReorderSteps'

const mocks = vi.hoisted(() => ({ updateStepPositions: vi.fn() }))

vi.mock('@apollo/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@apollo/client')>()),
  useMutation: () => [mocks.updateStepPositions],
}))
vi.mock('@/contexts/Editor', async () => {
  const { createContext } = await import('react')
  return {
    EditorContext: createContext({ flow: { updatedAt: '1700000000000' } }),
  }
})

const EMAIL = 'officer@agency.gov.sg'
const SENSITIVE_MESSAGE = `Update failed for ${EMAIL} with key sk_live_synthetic`

const STEP_POSITIONS: StepPositionInput[] = [
  {
    id: 'step-1',
    position: 2,
    type: StepEnumType.Action,
    config: { stepName: `Email payroll to ${EMAIL}`, approval: null },
  },
]

const probe: { reorder?: ReturnType<typeof useReorderSteps> } = {}

function Probe() {
  const reorder = useReorderSteps('flow-1')
  useEffect(() => {
    probe.reorder = reorder
  }, [reorder])
  return null
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => {
    root.render(<Probe />)
  })
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  mocks.updateStepPositions.mockReset()
  vi.restoreAllMocks()
})

describe('useReorderSteps handleReorderUpdate', () => {
  it.each<[string, unknown, string]>([
    [
      'a GraphQL error',
      new ApolloError({
        graphQLErrors: [
          {
            message: SENSITIVE_MESSAGE,
            code: 'BAD_USER_INPUT',
            extensions: { password: 'Synthetic-P@ssw0rd!' },
          } as GraphQLFormattedError,
        ],
      }),
      'BAD_USER_INPUT',
    ],
    [
      'a network error',
      new ApolloError({ networkError: new Error(SENSITIVE_MESSAGE) }),
      'NETWORK_ERROR',
    ],
    [
      'a non-Apollo error',
      new TypeError(SENSITIVE_MESSAGE, { cause: STEP_POSITIONS }),
      'UNKNOWN',
    ],
  ])('logs only a fixed message and code for %s', async (_, error, code) => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined)
    mocks.updateStepPositions.mockRejectedValue(error)

    await act(async () => {
      await expect(
        probe.reorder?.handleReorderUpdate(STEP_POSITIONS),
      ).resolves.toBeUndefined()
    })

    expect(consoleError.mock.calls).toEqual([
      ['Error updating step positions. Code:', code],
    ])
    expect(mocks.updateStepPositions).toHaveBeenCalledWith(
      expect.objectContaining({
        variables: {
          input: {
            stepPositions: STEP_POSITIONS,
            flow: { updatedAt: '1700000000000' },
          },
        },
      }),
    )
  })

  it('does not log when the mutation succeeds', async () => {
    const consoleError = vi.spyOn(console, 'error')
    mocks.updateStepPositions.mockResolvedValue({ data: {} })

    await act(async () => {
      await probe.reorder?.handleReorderUpdate(STEP_POSITIONS)
    })

    expect(consoleError).not.toHaveBeenCalled()
  })
})
