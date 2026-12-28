import fc from 'fast-check'
import { buildASTSchema, parse, validate } from 'graphql'
import { describe, expect, it } from 'vitest'

import { BadUserInputError } from '@/errors/graphql-errors'
import { typeDefs } from '@/graphql/__generated__/typeDefs.generated'
import { getAdminActionQueue } from '@/graphql/admin/helpers/get-admin-action-queue'
import { appActionQueues, mainActionQueue } from '@/queues/action'

const appKeysWithQueues = Object.keys(appActionQueues)

describe(getAdminActionQueue, () => {
  it('reaches the main queue through its core queue', () => {
    expect(getAdminActionQueue({ core: 'MAIN_ACTION' })).toBe(mainActionQueue)
  })

  it("reaches each app's own queue, never the main queue", () => {
    fc.assert(
      fc.property(fc.constantFrom(...appKeysWithQueues), (appKey) => {
        const queue = getAdminActionQueue({ appKey })

        expect(queue).toBe(appActionQueues[appKey])
        expect(queue).not.toBe(mainActionQueue)
      }),
    )
  })

  it('rejects any other app key instead of falling back to a queue', () => {
    fc.assert(
      fc.property(
        fc.string().filter((appKey) => !appKeysWithQueues.includes(appKey)),
        (appKey) => {
          expect(() => getAdminActionQueue({ appKey })).toThrow(
            BadUserInputError,
          )
        },
      ),
    )
  })

  it.each([
    { name: 'both keys', queue: '{ core: MAIN_ACTION, appKey: "tiles" }' },
    { name: 'neither key', queue: '{}' },
  ])('rejects a queue input with $name', ({ queue }) => {
    const document = parse(
      `query { admin { getPausedGroups(queue: ${queue}) } }`,
    )

    expect(
      validate(buildASTSchema(typeDefs), document).map(
        (error) => error.message,
      ),
    ).toStrictEqual([
      'OneOf Input Object "AdminQueueInput" must specify exactly one key.',
    ])
  })
})
