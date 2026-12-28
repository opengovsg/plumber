import fc from 'fast-check'
import { describe, expect, it } from 'vitest'

import { BadUserInputError } from '@/errors/graphql-errors'
import {
  getAdminActionQueue,
  MAIN_QUEUE_ADMIN_APP_KEY,
} from '@/graphql/admin/helpers/get-admin-action-queue'
import { appActionQueues, mainActionQueue } from '@/queues/action'

const appKeysWithQueues = Object.keys(appActionQueues)

describe(getAdminActionQueue, () => {
  it('reaches the main queue only through its reserved key', () => {
    expect(getAdminActionQueue(MAIN_QUEUE_ADMIN_APP_KEY)).toBe(mainActionQueue)
    expect(appKeysWithQueues).not.toContain(MAIN_QUEUE_ADMIN_APP_KEY)
  })

  it("reaches each app's own queue, never the main queue", () => {
    fc.assert(
      fc.property(fc.constantFrom(...appKeysWithQueues), (appKey) => {
        const queue = getAdminActionQueue(appKey)

        expect(queue).toBe(appActionQueues[appKey])
        expect(queue).not.toBe(mainActionQueue)
      }),
    )
  })

  it('rejects any other key instead of falling back to a queue', () => {
    fc.assert(
      fc.property(
        fc
          .string()
          .filter(
            (appKey) =>
              appKey !== MAIN_QUEUE_ADMIN_APP_KEY &&
              !appKeysWithQueues.includes(appKey),
          ),
        (appKey) => {
          expect(() => getAdminActionQueue(appKey)).toThrow(BadUserInputError)
        },
      ),
    )
  })
})
