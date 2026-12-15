import type { IExecutionStep } from '@plumber/types'
import { describe, expect, it } from 'vitest'

import {
  encodeOutputKeys,
  getAssistantDataOutMetadata,
} from '../../common/assistant-output'

describe('Pair assistant output', () => {
  it('keeps names that variables can hold and encodes the rest', () => {
    const encoded = encodeOutputKeys({
      'Needs review': false,
      'Dose (mg)': 500,
      'difficulty.score': 3,
    })

    expect(encoded['Needs review']).toBe(false)
    expect(Object.keys(encoded)).toEqual([
      'Needs review',
      `__HEX_ENCODED__${Buffer.from('Dose (mg)').toString('hex')}`,
      `__HEX_ENCODED__${Buffer.from('difficulty.score').toString('hex')}`,
    ])
  })

  it('labels outputs with their Pair names, in Pair order', async () => {
    const dataOut = encodeOutputKeys({
      'Dose (mg)': 500,
      Urgency: ['Routine', 'Urgent'],
      Summary: 'Take when needed',
    })

    const metadata = await getAssistantDataOutMetadata({
      dataOut,
    } as unknown as IExecutionStep)

    expect(Object.values(metadata ?? {})).toEqual([
      { label: 'Dose (mg)', type: 'ai_response', order: 1 },
      {
        label: 'Urgency',
        type: 'array',
        displayedValue: 'Routine, Urgent',
        order: 2,
      },
      { label: 'Summary', type: 'ai_response', order: 3 },
    ])
  })

  it('returns null before the step has run', async () => {
    await expect(
      getAssistantDataOutMetadata({ dataOut: null } as IExecutionStep),
    ).resolves.toBeNull()
  })
})
