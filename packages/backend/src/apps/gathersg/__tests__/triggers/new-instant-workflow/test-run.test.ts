import type { IGlobalVariable } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'

import trigger from '../../../triggers/new-instant-workflow'

describe('newInstantWorkflow testRun', () => {
  it('tags an invalid encryption key as config', async () => {
    const $ = fromPartial<IGlobalVariable>({
      step: { parameters: { encryptionKey: 'short' } },
      getLastExecutionStep: vi.fn<IGlobalVariable['getLastExecutionStep']>(),
      pushTriggerItem: vi.fn<IGlobalVariable['pushTriggerItem']>(),
    })

    await expect(trigger.testRun!($)).rejects.toMatchObject({
      kind: 'config',
      message: expect.stringContaining('Encryption key is not valid'),
    })
    expect($.pushTriggerItem).not.toHaveBeenCalled()
  })
})
