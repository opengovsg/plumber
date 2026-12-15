import { randomUUID } from 'node:crypto'

import { beforeEach, describe, expect, it } from 'vitest'

import { BadUserInputError, ForbiddenError } from '@/errors/graphql-errors'
import updateTable from '@/graphql/mutations/tiles/update-table'
import type TableMetadata from '@/models/table-metadata'
import type { DatabaseType } from '@/models/tiles/types'
import type User from '@/models/user'
import type Context from '@/types/express/context'

import {
  generateMockContext,
  generateMockTable,
  generateMockTableColumns,
} from './table.mock'
import { checkIfTableHasColumn } from './tiles-pg-helper'

describe.each<[DatabaseType]>([['ddb'], ['pg']])(
  'update table mutation: %s',
  (databaseType: DatabaseType) => {
    let context: Context
    let dummyTable: TableMetadata
    let dummyColumnId: string
    let editor: User
    let viewer: User

    beforeEach(async () => {
      context = await generateMockContext()

      const mockTable = await generateMockTable({
        userId: context.currentUser.id,
        databaseType: databaseType as 'ddb' | 'pg',
      })

      dummyTable = mockTable.table
      editor = mockTable.editor
      viewer = mockTable.viewer
      dummyColumnId = (
        await generateMockTableColumns({
          tableId: dummyTable.id,
          numColumns: 1,
          databaseType: databaseType as 'ddb' | 'pg',
        })
      )[0]
    })

    describe('table name changes', () => {
      it('is able to update table name', async () => {
        const newTableName = 'New Table Name'

        const updatedTable = await updateTable(
          {},
          {
            input: {
              id: dummyTable.id,
              name: newTableName,
              addedColumns: [],
              modifiedColumns: [],
              deletedColumns: [],
            },
          },
          context,
        )

        expect(updatedTable.name).toBe(newTableName)
      })

      it('will not amend table name if undefined', async () => {
        const updatedTable = await updateTable(
          {},
          {
            input: {
              id: dummyTable.id,
              addedColumns: [],
              modifiedColumns: [],
              deletedColumns: [],
            },
          },
          context,
        )

        expect(updatedTable.name).toBe('Test Table')
      })

      it('preserves AI Builder config when updating the table', async () => {
        await dummyTable.$query().patch({
          config: {
            aiBuilderConfig: {
              traceId: 'trace-create',
            },
          },
        })

        const updatedTable = await updateTable(
          {},
          {
            input: {
              id: dummyTable.id,
              name: 'Updated AI Tile',
            },
          },
          context,
        )

        expect(updatedTable.config).toStrictEqual({
          aiBuilderConfig: {
            traceId: 'trace-create',
          },
        })
      })
    })

    describe('adding columns to table', () => {
      it('should add columns to table with correct positions', async () => {
        const updatedTable = await updateTable(
          {},
          {
            input: {
              id: dummyTable.id,
              addedColumns: ['New Column 1', 'New Column 2'],
              modifiedColumns: [],
              deletedColumns: [],
            },
          },
          context,
        )

        const columns = await updatedTable
          .$relatedQuery('columns')
          .select('position', 'id')
          .orderBy('position')

        expect(columns).toHaveLength(3)
        expect(columns.map((c) => c.position)).toStrictEqual([0, 1, 2])
      })

      it.runIf(databaseType === 'pg')(
        'should add the columns to the underlying pg table',
        async () => {
          const updatedTable = await updateTable(
            {},
            {
              input: {
                id: dummyTable.id,
                addedColumns: ['New Column 1', 'New Column 2'],
                modifiedColumns: [],
                deletedColumns: [],
              },
            },
            context,
          )

          const columns = await updatedTable
            .$relatedQuery('columns')
            .select('position', 'id')
            .orderBy('position')

          await expect(
            checkIfTableHasColumn(dummyTable.id, columns[1].id),
          ).resolves.toBe(true)
          await expect(
            checkIfTableHasColumn(dummyTable.id, columns[2].id),
          ).resolves.toBe(true)
        },
      )

      it('should add columns to table with same name', async () => {
        const updatedTable = await updateTable(
          {},
          {
            input: {
              id: dummyTable.id,
              addedColumns: ['New Column 1', 'New Column 1', 'New Column 1'],
              modifiedColumns: [],
              deletedColumns: [],
            },
          },
          context,
        )

        const tableColumnCount = await updatedTable
          .$relatedQuery('columns')
          .resultSize()

        expect(tableColumnCount).toBe(4)
      })
    })

    describe('modify columns in table', () => {
      it('should modify column name', async () => {
        const updatedTable = await updateTable(
          {},
          {
            input: {
              id: dummyTable.id,
              addedColumns: [],
              modifiedColumns: [
                {
                  id: dummyColumnId,
                  name: 'New Column Name',
                },
              ],
              deletedColumns: [],
            },
          },
          context,
        )

        expect(updatedTable.columns[0].name).toBe('New Column Name')
      })

      it('should modify column widths', async () => {
        await dummyTable
          .$relatedQuery('columns')
          .findById(dummyColumnId)
          .patch({
            config: {
              aiBuilderConfig: {
                traceId: 'trace-create',
                tool: 'create_tile',
              },
            },
          })

        const updatedTable = await updateTable(
          {},
          {
            input: {
              id: dummyTable.id,
              addedColumns: [],
              modifiedColumns: [
                {
                  id: dummyColumnId,
                  name: 'New Column Name',
                  config: {
                    width: 100,
                  },
                },
              ],
              deletedColumns: [],
            },
          },
          context,
        )

        expect(updatedTable.columns[0].config).toStrictEqual({
          width: 100,
          aiBuilderConfig: {
            traceId: 'trace-create',
            tool: 'create_tile',
          },
        })
      })

      it('should fail if column does not exist', async () => {
        const updateTableAction = updateTable(
          {},
          {
            input: {
              id: dummyTable.id,
              addedColumns: [],
              modifiedColumns: [
                {
                  id: randomUUID(),
                  name: 'New Column Name',
                },
              ],
              deletedColumns: [],
            },
          },
          context,
        )

        await expect(updateTableAction).rejects.toThrow()
      })
    })

    describe('delete columns in table', () => {
      it('should delete columns', async () => {
        // add more columns for deletion
        const updatedTable = await updateTable(
          {},
          {
            input: {
              id: dummyTable.id,
              addedColumns: ['New Column 1', 'New Column 2'],
              modifiedColumns: [],
            },
          },
          context,
        )

        await updateTable(
          {},
          {
            input: {
              id: dummyTable.id,
              addedColumns: [],
              modifiedColumns: [],
              deletedColumns: [
                updatedTable.columns[0].id,
                updatedTable.columns[1].id,
              ],
            },
          },
          context,
        )

        const tableColumnCount = await dummyTable
          .$relatedQuery('columns')
          .resultSize()

        expect(tableColumnCount).toBe(1)
      })

      it.runIf(databaseType === 'pg')(
        'should delete the columns from the underlying pg table',
        async () => {
          // add more columns for deletion
          const updatedTable = await updateTable(
            {},
            {
              input: {
                id: dummyTable.id,
                addedColumns: ['New Column 1', 'New Column 2'],
                modifiedColumns: [],
              },
            },
            context,
          )

          await updateTable(
            {},
            {
              input: {
                id: dummyTable.id,
                addedColumns: [],
                modifiedColumns: [],
                deletedColumns: [
                  updatedTable.columns[0].id,
                  updatedTable.columns[1].id,
                ],
              },
            },
            context,
          )

          await expect(
            checkIfTableHasColumn(dummyTable.id, updatedTable.columns[0].id),
          ).resolves.toBe(false)
          await expect(
            checkIfTableHasColumn(dummyTable.id, updatedTable.columns[1].id),
          ).resolves.toBe(false)
        },
      )

      it('should not delete last column', async () => {
        await expect(() =>
          updateTable(
            {},
            {
              input: {
                id: dummyTable.id,
                addedColumns: [],
                modifiedColumns: [],
                deletedColumns: [dummyColumnId],
              },
            },
            context,
          ),
        ).rejects.toThrow()
      })

      it('should throw an error if trying to delete a column from a different table', async () => {
        // add more columns for deletion
        await updateTable(
          {},
          {
            input: {
              id: dummyTable.id,
              addedColumns: ['New Column 1', 'New Column 2'],
              modifiedColumns: [],
            },
          },
          context,
        )

        const dummyTable2 = await context.currentUser
          .$relatedQuery('tables')
          .insertGraph({
            name: 'Test Table',
            role: 'owner',
          })

        const dummmyColumn2 = await dummyTable2
          .$relatedQuery('columns')
          .insert({
            name: 'Test Column',
          })

        await expect(
          updateTable(
            {},
            {
              input: {
                id: dummyTable.id,
                addedColumns: [],
                modifiedColumns: [],
                deletedColumns: [dummmyColumn2.id],
              },
            },
            context,
          ),
        ).rejects.toThrow(BadUserInputError)
      })
    })

    it('should allow collaborators with edit rights to call this function', async () => {
      context.currentUser = editor
      await expect(
        updateTable(
          {},
          {
            input: {
              id: dummyTable.id,
              name: 'editor changed name',
              addedColumns: [],
              modifiedColumns: [],
              deletedColumns: [],
            },
          },
          context,
        ),
      ).resolves.toBeDefined()
    })

    it('should throw an error if user does not have edit access', async () => {
      context.currentUser = viewer
      await expect(
        updateTable(
          {},
          {
            input: {
              id: dummyTable.id,
              name: 'viewer changed name',
              addedColumns: [],
              modifiedColumns: [],
              deletedColumns: [],
            },
          },
          context,
        ),
      ).rejects.toThrow(ForbiddenError)
    })
  },
)
