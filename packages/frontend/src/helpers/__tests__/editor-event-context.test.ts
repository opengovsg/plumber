import type { CaptureResult } from 'posthog-js'
import { afterEach, describe, expect, it } from 'vitest'

import {
  addEditorEventContext,
  clearAiBuilderEventFlow,
  clearEditorEventFlow,
  clearEditorEventStep,
  setAiBuilderEventFlow,
  setEditorEventFlow,
  setEditorEventStep,
} from '../editor-event-context'

function makeEvent(
  properties: CaptureResult['properties'] = {},
  event = '$autocapture',
): CaptureResult {
  return { uuid: 'uuid-1', event, properties }
}

function propertiesOf(event: CaptureResult): CaptureResult['properties'] {
  const result = addEditorEventContext(event)
  expect(result).not.toBeNull()
  return result?.properties ?? {}
}

const STEP = { id: 'step-1', appKey: 'postman', key: 'sendTransactionalEmail' }

afterEach(() => {
  clearEditorEventFlow()
  clearEditorEventStep()
  clearAiBuilderEventFlow()
})

describe('addEditorEventContext', () => {
  it('leaves events untouched when no context is set', () => {
    expect(propertiesOf(makeEvent({ $current_url: '/flows' }))).toEqual({
      $current_url: '/flows',
    })
  })

  it('adds the pipe and the open step', () => {
    setEditorEventFlow('flow-1')
    setEditorEventStep(STEP)

    expect(propertiesOf(makeEvent())).toEqual({
      flow_id: 'flow-1',
      step_id: 'step-1',
      step_app_key: 'postman',
      step_action_key: 'sendTransactionalEmail',
    })
  })

  it('omits a step app or action that is not chosen yet', () => {
    setEditorEventStep({ id: 'step-1', appKey: undefined, key: undefined })

    expect(propertiesOf(makeEvent())).toEqual({ step_id: 'step-1' })
  })

  it('stops adding context once cleared', () => {
    setEditorEventFlow('flow-1')
    setEditorEventStep(STEP)
    setAiBuilderEventFlow(true)
    clearEditorEventStep()

    expect(propertiesOf(makeEvent())).toEqual({
      flow_id: 'flow-1',
      is_ai_builder_flow: true,
      is_first_edit: true,
    })

    clearEditorEventFlow()
    clearAiBuilderEventFlow()

    expect(propertiesOf(makeEvent())).toEqual({})
  })

  it('keeps a property the event already sets', () => {
    setEditorEventFlow('flow-1')

    expect(propertiesOf(makeEvent({ flow_id: 'flow-2' }))).toEqual({
      flow_id: 'flow-2',
    })
  })

  it('skips the open step when a card click names a different step', () => {
    setEditorEventFlow('flow-1')
    setEditorEventStep(STEP)

    expect(propertiesOf(makeEvent({ step_id: 'step-2' }))).toEqual({
      flow_id: 'flow-1',
      step_id: 'step-2',
    })
  })

  it('leaves replay snapshots untouched', () => {
    setEditorEventFlow('flow-1')

    expect(propertiesOf(makeEvent({}, '$snapshot'))).toEqual({})
  })

  it('returns the event unchanged instead of throwing', () => {
    setEditorEventFlow('flow-1')
    const broken = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('broken')
        },
      },
    )
    const event = makeEvent(broken)

    expect(addEditorEventContext(event)).toBe(event)
  })
})
