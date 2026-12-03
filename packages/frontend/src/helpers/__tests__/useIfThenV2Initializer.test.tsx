// @vitest-environment jsdom
import { MockedProvider } from '@apollo/client/testing'
import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
// oxlint-disable-next-line react-doctor/no-react-dom-deprecated-apis -- React 18.2 exports act only from react-dom/test-utils
import { act } from 'react-dom/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { UpdateStepMutationVariables } from '@/graphql/__generated__/graphql'
import type { EditorStep } from '@/graphql/editor-flow'
import { UPDATE_STEP } from '@/graphql/mutations/update-step'
import { useIfThenV2Initializer } from '@/helpers/toolbox'
import { buildEditorStep } from '@/test/build-editor-step'

type Initialize = (
  step: EditorStep,
  flowUpdatedAt: string,
) => Promise<EditorStep>

const FLOW_UPDATED_AT = '1796270706000'

const Harness = ({
  onReady,
}: {
  onReady: (initialize: Initialize) => void
}) => {
  const [initialize] = useIfThenV2Initializer()

  useEffect(() => onReady(initialize), [initialize, onReady])

  return null
}

describe(useIfThenV2Initializer, () => {
  let root: ReturnType<typeof createRoot>
  let initialize: Initialize | undefined

  const sentVariables =
    vi.fn<(variables: UpdateStepMutationVariables) => void>()

  beforeEach(() => {
    // oxlint-disable-next-line no-undef -- jsdom provides document
    root = createRoot(document.createElement('div'))
    act(() => {
      root.render(
        <MockedProvider
          mocks={[
            {
              request: { query: UPDATE_STEP },
              variableMatcher: (variables: UpdateStepMutationVariables) => {
                sentVariables(variables)

                return true
              },
              result: { data: { updateStep: null } },
            },
          ]}
        >
          <Harness
            onReady={(ready) => {
              initialize = ready
            }}
          />
        </MockedProvider>,
      )
    })
  })

  afterEach(() => {
    act(() => root.unmount())
    sentVariables.mockClear()
  })

  // GET_FLOW steps carry no `flow`, so the edit-conflict timestamp must come from the editor's flow.
  it('sends the editor flow updatedAt for a step from GET_FLOW', async () => {
    const step = buildEditorStep({ id: 'empty-step', flowId: 'flow-1' })

    await act(async () => {
      await initialize?.(step, FLOW_UPDATED_AT)
    })

    expect(sentVariables).toHaveBeenCalledWith({
      input: expect.objectContaining({
        id: 'empty-step',
        flow: { id: 'flow-1', updatedAt: FLOW_UPDATED_AT },
      }),
    })
  })
})
