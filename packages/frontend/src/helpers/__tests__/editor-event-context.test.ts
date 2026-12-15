import type { CaptureResult } from 'posthog-js'
import { afterEach, describe, expect, it } from 'vitest'

import {
  addEditorEventContext,
  clearAiBuilderEventFlow,
  clearEditorEventFlow,
  clearEditorEventStep,
  getStepCaptureAttributes,
  getStepEventProperties,
  setAiBuilderEventFlow,
  setEditorEventFlow,
  setEditorEventStep,
} from '../editor-event-context'

const FLOW_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_FLOW_ID = '22222222-2222-4222-8222-222222222222'
const CANVAS = `/editor/${FLOW_ID}`

const makeEvent = (
  properties: CaptureResult['properties'] = {},
  event = '$autocapture',
  pathname = CANVAS,
): CaptureResult => ({
  uuid: 'uuid-1',
  event,
  properties: { $pathname: pathname, ...properties },
})

const propertiesOf = (event: CaptureResult): CaptureResult['properties'] => {
  const result = addEditorEventContext(event)
  expect(result).not.toBeNull()
  const { $pathname: _pathname, ...rest } = result?.properties ?? {}

  return rest
}

const STEP = { id: 'step-1', appKey: 'postman', key: 'sendTransactionalEmail' }

afterEach(() => {
  clearEditorEventFlow()
  clearEditorEventStep()
  clearAiBuilderEventFlow()
})

describe('addEditorEventContext', () => {
  it('leaves events off the editor untouched', () => {
    setEditorEventFlow(FLOW_ID)
    setEditorEventStep(STEP)

    expect(propertiesOf(makeEvent({}, '$pageview', '/flows'))).toStrictEqual({})
    expect(
      propertiesOf(makeEvent({}, '$pageview', '/editor/ai')),
    ).toStrictEqual({})
  })

  it('adds the pipe and the open step', () => {
    setEditorEventFlow(FLOW_ID)
    setEditorEventStep(STEP)

    expect(propertiesOf(makeEvent())).toStrictEqual({
      flow_id: FLOW_ID,
      step_id: 'step-1',
      step_app_key: 'postman',
      step_action_key: 'sendTransactionalEmail',
    })
  })

  it('reads an uppercase pipe ID in the URL as the same pipe', () => {
    const flowId = 'abcdef12-3456-4789-8abc-def123456789'
    setEditorEventFlow(flowId)
    setEditorEventStep(STEP)

    expect(
      propertiesOf(
        makeEvent({}, '$autocapture', `/editor/${flowId.toUpperCase()}`),
      ),
    ).toStrictEqual({
      flow_id: flowId,
      step_id: 'step-1',
      step_app_key: 'postman',
      step_action_key: 'sendTransactionalEmail',
    })
  })

  it('reads the editor URLs React Router opens', () => {
    setEditorEventFlow(FLOW_ID)
    setEditorEventStep(STEP)

    const canvas = {
      flow_id: FLOW_ID,
      step_id: 'step-1',
      step_app_key: 'postman',
      step_action_key: 'sendTransactionalEmail',
    }

    expect(
      propertiesOf(
        makeEvent({}, '$autocapture', `/editor/%31${FLOW_ID.slice(1)}`),
      ),
    ).toStrictEqual(canvas)
    expect(
      propertiesOf(makeEvent({}, '$autocapture', `${CANVAS}//`)),
    ).toStrictEqual(canvas)
    expect(
      propertiesOf(makeEvent({}, '$pageview', `${CANVAS}/share//`)),
    ).toStrictEqual({ flow_id: FLOW_ID })
  })

  it('names no pipe on an editor URL with no matching route', () => {
    setEditorEventFlow(FLOW_ID)

    expect(
      propertiesOf(makeEvent({}, '$pageview', `${CANVAS}/typo`)),
    ).toStrictEqual({})
    expect(
      propertiesOf(makeEvent({}, '$pageview', `${CANVAS}/share/extra`)),
    ).toStrictEqual({})
  })

  it('names the pipe from the URL before the editor sets its context', () => {
    expect(propertiesOf(makeEvent({}, '$pageview'))).toStrictEqual({
      flow_id: FLOW_ID,
    })
  })

  it('drops the step and flags set for another pipe', () => {
    setEditorEventFlow(OTHER_FLOW_ID)
    setEditorEventStep(STEP)
    setAiBuilderEventFlow(true)

    expect(propertiesOf(makeEvent({}, '$pageview'))).toStrictEqual({
      flow_id: FLOW_ID,
    })
  })

  it('names the pipe on its settings pages, without the drawer step', () => {
    setEditorEventFlow(FLOW_ID)
    setEditorEventStep(STEP)

    expect(
      propertiesOf(makeEvent({}, '$pageview', `${CANVAS}/notifications`)),
    ).toStrictEqual({ flow_id: FLOW_ID })
  })

  it('omits a step app or action that is not chosen yet', () => {
    setEditorEventFlow(FLOW_ID)
    setEditorEventStep({ id: 'step-1', appKey: undefined, key: undefined })

    expect(propertiesOf(makeEvent())).toStrictEqual({
      flow_id: FLOW_ID,
      step_id: 'step-1',
    })
  })

  it('stops adding the step and flags once cleared', () => {
    setEditorEventFlow(FLOW_ID)
    setEditorEventStep(STEP)
    setAiBuilderEventFlow(true)
    clearEditorEventStep()

    expect(propertiesOf(makeEvent())).toStrictEqual({
      flow_id: FLOW_ID,
      is_ai_builder_flow: true,
      is_first_edit: true,
    })

    clearAiBuilderEventFlow()

    expect(propertiesOf(makeEvent())).toStrictEqual({ flow_id: FLOW_ID })
  })

  it('keeps a property the event already sets', () => {
    setEditorEventFlow(FLOW_ID)

    expect(propertiesOf(makeEvent({ flow_id: OTHER_FLOW_ID }))).toStrictEqual({
      flow_id: OTHER_FLOW_ID,
    })
  })

  it('skips the open step when a card click names a different step', () => {
    setEditorEventFlow(FLOW_ID)
    setEditorEventStep(STEP)

    expect(propertiesOf(makeEvent({ step_id: 'step-2' }))).toStrictEqual({
      flow_id: FLOW_ID,
      step_id: 'step-2',
    })
  })

  it('keeps the pipe and step a delete names after the user navigates away', () => {
    const deleted = { id: 'step-2', appKey: 'tiles', key: 'createTileRow' }

    expect(
      propertiesOf(
        makeEvent(
          { flow_id: FLOW_ID, ...getStepEventProperties(deleted) },
          'flow_step_deleted',
          '/flows',
        ),
      ),
    ).toStrictEqual({
      flow_id: FLOW_ID,
      step_id: 'step-2',
      step_app_key: 'tiles',
      step_action_key: 'createTileRow',
    })
  })

  it('adds no context from the current pipe to an event that names another', () => {
    setEditorEventFlow(FLOW_ID)
    setEditorEventStep(STEP)
    setAiBuilderEventFlow(true)
    const deleted = { id: 'step-2', appKey: 'tiles', key: 'createTileRow' }

    expect(
      propertiesOf(
        makeEvent(
          { flow_id: OTHER_FLOW_ID, ...getStepEventProperties(deleted) },
          'flow_step_deleted',
        ),
      ),
    ).toStrictEqual({
      flow_id: OTHER_FLOW_ID,
      step_id: 'step-2',
      step_app_key: 'tiles',
      step_action_key: 'createTileRow',
    })
  })

  it('leaves replay snapshots untouched', () => {
    setEditorEventFlow(FLOW_ID)

    expect(propertiesOf(makeEvent({}, '$snapshot'))).toStrictEqual({})
  })

  it('returns the event unchanged instead of throwing', () => {
    setEditorEventFlow(FLOW_ID)

    const broken = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('broken')
        },
      },
    )

    const event: CaptureResult = {
      uuid: 'uuid-1',
      event: '$autocapture',
      properties: broken,
    }

    expect(addEditorEventContext(event)).toBe(event)
  })
})

describe('getStepCaptureAttributes', () => {
  it('names each attribute after the event property it becomes', () => {
    expect(getStepCaptureAttributes(STEP)).toStrictEqual({
      'data-ph-capture-attribute-step_id': 'step-1',
      'data-ph-capture-attribute-step_app_key': 'postman',
      'data-ph-capture-attribute-step_action_key': 'sendTransactionalEmail',
    })
  })
})
