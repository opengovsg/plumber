import { describe, expect, it } from 'vitest'

import {
  appendStepAiBuilderEvent,
  createStepAiBuilderConfig,
  stampStepDeletedByAi,
} from '../step-ai-builder-config'

describe('step AI builder config', () => {
  it('stamps create_pipe origin', () => {
    expect(createStepAiBuilderConfig('trace-1', 'create_pipe')).toStrictEqual({
      aiBuilderConfig: [
        {
          traceId: 'trace-1',
          tool: 'create_pipe',
        },
      ],
    })
  })

  it('skips empty trace ids', () => {
    expect(createStepAiBuilderConfig('', 'create_pipe')).toStrictEqual({})
  })

  it('stamps create_step origin', () => {
    expect(createStepAiBuilderConfig('trace-2', 'create_step')).toStrictEqual({
      aiBuilderConfig: [
        {
          traceId: 'trace-2',
          tool: 'create_step',
        },
      ],
    })
  })

  it('appends delete_step on an AI-created step', () => {
    expect(
      stampStepDeletedByAi(
        {
          aiBuilderConfig: [
            {
              traceId: 'trace-create',
              tool: 'create_pipe',
            },
          ],
        },
        'trace-delete',
      ),
    ).toStrictEqual({
      aiBuilderConfig: [
        {
          traceId: 'trace-create',
          tool: 'create_pipe',
        },
        {
          traceId: 'trace-delete',
          tool: 'delete_step',
        },
      ],
    })
  })

  it('stamps delete_step on a user-created step', () => {
    expect(stampStepDeletedByAi({}, 'trace-delete')).toStrictEqual({
      aiBuilderConfig: [
        {
          traceId: 'trace-delete',
          tool: 'delete_step',
        },
      ],
    })
  })

  it('appends update_step_parameters once per trace', () => {
    const first = appendStepAiBuilderEvent(
      {
        aiBuilderConfig: [
          {
            traceId: 'trace-create',
            tool: 'create_pipe',
          },
        ],
      },
      { traceId: 'trace-update', tool: 'update_step_parameters' },
      { skipIfRecorded: true },
    )

    expect(first).toStrictEqual({
      aiBuilderConfig: [
        {
          traceId: 'trace-create',
          tool: 'create_pipe',
        },
        {
          traceId: 'trace-update',
          tool: 'update_step_parameters',
        },
      ],
    })

    expect(
      appendStepAiBuilderEvent(
        first,
        { traceId: 'trace-update', tool: 'update_step_parameters' },
        { skipIfRecorded: true },
      ),
    ).toStrictEqual(first)
  })
})
