import type { IGlobalVariable } from '@plumber/types'
import type { QueryResultRow } from 'pg'
import { afterEach, describe, expect, it } from 'vitest'

import { ForbiddenError } from '@/errors/graphql-errors'
import StepError from '@/errors/step'
import TableCollaborator from '@/models/table-collaborators'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording } from '@/test/record-queries'

const $ = {} as IGlobalVariable

let collaboratorQueries: QueryRecording | undefined

// Answers only the lookup of user-id on table-id, so a lookup of anything else fails with its SQL.
const mockCollaborator = (collaborator: QueryResultRow | undefined) => {
  collaboratorQueries = recordModelQueries(({ statement, bindings }) => {
    const isCollaboratorLookup =
      statement.startsWith(
        'select table_collaborators.* from table_collaborators',
      ) &&
      bindings.includes('user-id') &&
      bindings.includes('table-id')

    const rows = collaborator ? [collaborator] : []

    return isCollaboratorLookup ? { rows } : undefined
  })
}

describe('TableCollaborator.hasAccess', () => {
  afterEach(() => {
    collaboratorQueries?.restore()
  })

  it.each([
    ['is not a collaborator', undefined],
    ['is only a viewer', { role: 'viewer' as const }],
  ])(
    'throws a config StepError in a step when the user %s',
    async (_, collaborator) => {
      mockCollaborator(collaborator)

      const promise = TableCollaborator.hasAccess(
        'user-id',
        'table-id',
        'editor',
        $,
      )

      await expect(promise).rejects.toBeInstanceOf(StepError)
      await expect(promise).rejects.toMatchObject({ kind: 'config' })
    },
  )

  it('throws a ForbiddenError outside a step', async () => {
    mockCollaborator(undefined)

    await expect(
      TableCollaborator.hasAccess('user-id', 'table-id', 'editor'),
    ).rejects.toBeInstanceOf(ForbiddenError)
  })

  it('allows a user whose role is high enough', async () => {
    mockCollaborator({ role: 'owner' })

    await expect(
      TableCollaborator.hasAccess('user-id', 'table-id', 'editor', $),
    ).resolves.toBeUndefined()
  })
})
