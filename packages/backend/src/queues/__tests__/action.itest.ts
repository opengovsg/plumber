import { describe, expect, it } from 'vitest'

import apps from '@/apps'

import { actionQueuesByName } from '../action'

describe('Action Queues', () => {
  // Colon is a reserved character for makeActionJobId
  it('does not have any queues with colon in its name', () => {
    for (const queueName of Object.keys(actionQueuesByName)) {
      expect(queueName).not.toContain(':')
    }
  })

  it('check that delayable queues have queue rate limits defined', () => {
    const delayableQueues = Object.values(apps).flatMap(({ queue }) =>
      queue?.isQueueDelayable ? [queue] : [],
    )

    for (const queue of delayableQueues) {
      expect(queue.queueRateLimit).not.toBeNull()
      expect(queue.queueRateLimit).not.toBeUndefined()
    }
  })
})
