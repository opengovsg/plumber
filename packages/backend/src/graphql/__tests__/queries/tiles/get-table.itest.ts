import { randomUUID } from 'node:crypto'

import { beforeEach, describe, expect, it } from 'vitest'

import { NotFoundError } from '@/errors/graphql-errors/not-found'
import TableMetadataResolver from '@/graphql/custom-resolvers/table-metadata'
import getTable from '@/graphql/queries/tiles/get-table'
import TableCollaborator from '@/models/table-collaborators'
import type TableMetadata from '@/models/table-metadata'
import type { DatabaseType } from '@/models/tiles/types'
import type User from '@/models/user'
import { makeGraphqlContext } from '@/test/make-graphql-context'
import type Context from '@/types/express/context'

import {
  generateMockContext,
  generateMockTable,
  generateMockTableColumns,
} from '../../mutations/tiles/table.mock'

describe.each<[DatabaseType]>([['ddb'], ['pg']])(
  'get single table query: %s',
  (databaseType: DatabaseType) => {
    let context: Context
    let dummyTable: TableMetadata
    let dummyColumnIds: string[] = []
    let editor: User
    let viewer: User

    beforeEach(async () => {
      context = await generateMockContext()

      const mockTable = await generateMockTable({
        userId: context.currentUser.id,
        databaseType,
      })

      dummyTable = mockTable.table
      editor = mockTable.editor
      viewer = mockTable.viewer

      dummyColumnIds = await generateMockTableColumns({
        tableId: dummyTable.id,
        numColumns: 5,
        databaseType,
      })
    })

    it('should return table metadata with ordered columns', async () => {
      const table = await getTable(
        {},
        {
          tableId: dummyTable.id,
        },
        context,
      )

      expect(table).toMatchObject({
        id: dummyTable.id,
        name: dummyTable.name,
      })

      const columns = await TableMetadataResolver.columns(
        dummyTable,
        {},
        makeGraphqlContext(),
      )

      expect(columns!.map((c) => c.id)).toStrictEqual(dummyColumnIds)
    })

    it('should return table metadata with role', async () => {
      const table = await getTable(
        {},
        {
          tableId: dummyTable.id,
        },
        context,
      )

      expect(table.role).toBe('owner')
    })

    it('should return empty array of columns if no columns exist', async () => {
      const { table: insertedTable } = await generateMockTable({
        userId: context.currentUser.id,
        databaseType,
      })

      const table = await getTable(
        {},
        {
          tableId: insertedTable.id,
        },
        context,
      )

      const columns = await TableMetadataResolver.columns(
        table,
        {},
        makeGraphqlContext(),
      )

      expect(columns).toHaveLength(0)
    })

    it('should throw an error if table does not exist', async () => {
      await expect(
        getTable(
          {},
          {
            tableId: randomUUID(),
          },
          context,
        ),
      ).rejects.toThrow(NotFoundError)
    })

    it('should throw an error if collaborator does not exist or is soft deleted', async () => {
      context.currentUser = editor
      await TableCollaborator.query()
        .delete()
        .where('table_id', dummyTable.id)
        .andWhere('user_id', editor.id)
      await expect(
        getTable(
          {},
          {
            tableId: dummyTable.id,
          },
          context,
        ),
      ).rejects.toThrow(NotFoundError)
    })

    it('should allow all collaborators to call this function', async () => {
      context.currentUser = editor
      await expect(
        getTable(
          {},
          {
            tableId: dummyTable.id,
          },
          context,
        ),
      ).resolves.toBeDefined()

      context.currentUser = viewer
      await expect(
        getTable(
          {},
          {
            tableId: dummyTable.id,
          },
          context,
        ),
      ).resolves.toBeDefined()
    })

    it('should return all collaborators ordered by roles', async () => {
      const table = await getTable(
        {},
        {
          tableId: dummyTable.id,
        },
        context,
      )

      const collaborators = await TableMetadataResolver.collaborators(
        table,
        {},
        makeGraphqlContext(),
      )

      // Spread each User model so the comparison checks fields, not the class.
      expect(
        collaborators?.map((collaborator) => ({ ...collaborator })),
      ).toStrictEqual([
        { email: context.currentUser.email, role: 'owner' },
        { email: editor.email, role: 'editor' },
        { email: viewer.email, role: 'viewer' },
      ])
    })
  },
)
