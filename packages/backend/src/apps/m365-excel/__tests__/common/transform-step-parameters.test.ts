import type { IJSONObject } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it } from 'vitest'

import { stepTransformer } from '../../common/transform-step-parameters'

const { transformStepParameters, getLatestStepVersion } = stepTransformer

// There is 1 transformer (v1→v2), so latest version is 2.
describe('transformStepParameters', () => {
  describe('version routing', () => {
    it('version 1: applies the transformer (old format)', () => {
      const result = transformStepParameters(
        'getTableRow',
        {
          fileId: 'file123',
          tableId: 'table456',
          lookupColumn: 'Email',
          lookupValue: 'test@example.com',
        },
        1,
      )

      expect(result).toHaveProperty('filters')
      expect(result).not.toHaveProperty('lookupColumn')
      expect(result).not.toHaveProperty('lookupValue')
    })

    it('version 2: already latest, returns parameters unchanged', () => {
      const input = {
        fileId: 'file123',
        tableId: 'table456',
        filters: [{ lookupColumn: 'Email', lookupValue: 'test@example.com' }],
      }

      expect(transformStepParameters('getTableRow', input, 2)).toStrictEqual(
        input,
      )
    })
  })

  describe('transformLookupConditionsToFilters - old format to new format', () => {
    it('transforms old lookup parameters to filters array', () => {
      const result = transformStepParameters(
        'getTableRow',
        {
          fileId: 'file123',
          tableId: 'table456',
          lookupColumn: 'Email',
          lookupValue: 'test@example.com',
        },
        1,
      )

      expect(result).toStrictEqual({
        fileId: 'file123',
        tableId: 'table456',
        filters: [
          {
            lookupColumn: 'Email',
            lookupValue: 'test@example.com',
          },
        ],
      })
    })

    it('transforms with empty lookupValue', () => {
      const result = transformStepParameters(
        'getTableRow',
        {
          fileId: 'file123',
          tableId: 'table456',
          lookupColumn: 'Status',
          lookupValue: '',
        },
        1,
      )

      expect(result).toStrictEqual({
        fileId: 'file123',
        tableId: 'table456',
        filters: [
          {
            lookupColumn: 'Status',
            lookupValue: '',
          },
        ],
      })
    })

    it('transforms with missing lookupValue (undefined)', () => {
      const result = transformStepParameters(
        'getTableRow',
        {
          fileId: 'file123',
          tableId: 'table456',
          lookupColumn: 'Name',
        },
        1,
      )

      expect(result).toStrictEqual({
        fileId: 'file123',
        tableId: 'table456',
        filters: [
          {
            lookupColumn: 'Name',
            lookupValue: '',
          },
        ],
      })
    })

    it('preserves all other parameters during transformation', () => {
      const result = transformStepParameters(
        'updateTableRow',
        {
          fileId: 'file123',
          tableId: 'table456',
          lookupColumn: 'ID',
          lookupValue: '42',
          columnsToUpdate: [{ columnName: 'Status', value: 'Complete' }],
          someOtherField: 'preserved',
        },
        1,
      )

      expect(result).toStrictEqual({
        fileId: 'file123',
        tableId: 'table456',
        columnsToUpdate: [{ columnName: 'Status', value: 'Complete' }],
        someOtherField: 'preserved',
        filters: [
          {
            lookupColumn: 'ID',
            lookupValue: '42',
          },
        ],
      })
    })
  })

  describe('transformLookupConditionsToFilters - idempotency', () => {
    it('is idempotent when filters already exist', () => {
      const input = {
        fileId: 'file123',
        tableId: 'table456',
        filters: [
          {
            lookupColumn: 'Email',
            lookupValue: 'test@example.com',
          },
        ],
      }

      const result = transformStepParameters('getTableRow', input, 1)

      expect(result).toStrictEqual(input)
    })

    it('is idempotent when called multiple times', () => {
      const input = {
        fileId: 'file123',
        tableId: 'table456',
        lookupColumn: 'Email',
        lookupValue: 'test@example.com',
      }

      const firstTransform = transformStepParameters('getTableRow', input, 1)

      const secondTransform = transformStepParameters(
        'getTableRow',
        firstTransform,
        1,
      )

      const thirdTransform = transformStepParameters(
        'getTableRow',
        secondTransform,
        1,
      )

      expect(firstTransform).toStrictEqual(secondTransform)
      expect(secondTransform).toStrictEqual(thirdTransform)
    })

    it('prefers filters when both old and new formats present', () => {
      const result = transformStepParameters(
        'getTableRow',
        {
          fileId: 'file123',
          tableId: 'table456',
          lookupColumn: 'OldColumn',
          lookupValue: 'old value',
          filters: [
            {
              lookupColumn: 'NewColumn',
              lookupValue: 'new value',
            },
          ],
        },
        1,
      )

      expect(result).toStrictEqual({
        fileId: 'file123',
        tableId: 'table456',
        filters: [
          {
            lookupColumn: 'NewColumn',
            lookupValue: 'new value',
          },
        ],
      })
    })

    it('removes old parameters when filters exist', () => {
      const result = transformStepParameters(
        'getTableRow',
        {
          fileId: 'file123',
          tableId: 'table456',
          lookupColumn: 'Email',
          lookupValue: 'test@example.com',
          filters: [
            {
              lookupColumn: 'Email',
              lookupValue: 'test@example.com',
            },
          ],
        },
        1,
      )

      expect(result).not.toHaveProperty('lookupColumn')
      expect(result).not.toHaveProperty('lookupValue')
      expect(result).toHaveProperty('filters')
    })
  })

  describe('transformLookupConditionsToFilters - edge cases', () => {
    it('handles empty filters array by falling back to old params', () => {
      const result = transformStepParameters(
        'getTableRow',
        {
          fileId: 'file123',
          tableId: 'table456',
          lookupColumn: 'Email',
          lookupValue: 'test@example.com',
          filters: [],
        },
        1,
      )

      expect(result).toStrictEqual({
        fileId: 'file123',
        tableId: 'table456',
        filters: [
          {
            lookupColumn: 'Email',
            lookupValue: 'test@example.com',
          },
        ],
      })
    })

    it('handles null filters by falling back to old params', () => {
      const result = transformStepParameters(
        'getTableRow',
        {
          fileId: 'file123',
          tableId: 'table456',
          lookupColumn: 'Email',
          lookupValue: 'test@example.com',
          filters: null,
        },
        1,
      )

      expect(result).toStrictEqual({
        fileId: 'file123',
        tableId: 'table456',
        filters: [
          {
            lookupColumn: 'Email',
            lookupValue: 'test@example.com',
          },
        ],
      })
    })

    it('handles undefined filters by falling back to old params', () => {
      const result = transformStepParameters(
        'getTableRow',
        fromPartial<IJSONObject>({
          fileId: 'file123',
          tableId: 'table456',
          lookupColumn: 'Email',
          lookupValue: 'test@example.com',
          filters: undefined,
        }),
        1,
      )

      expect(result).toStrictEqual({
        fileId: 'file123',
        tableId: 'table456',
        filters: [
          {
            lookupColumn: 'Email',
            lookupValue: 'test@example.com',
          },
        ],
      })
    })

    it('returns parameters unchanged when no transformation needed', () => {
      const input = {
        fileId: 'file123',
        tableId: 'table456',
        someOtherField: 'value',
      }

      const result = transformStepParameters('getTableRow', input, 1)

      expect(result).toStrictEqual(input)
    })

    it('handles parameters with only lookupColumn (no lookupValue)', () => {
      const result = transformStepParameters(
        'getTableRow',
        {
          fileId: 'file123',
          tableId: 'table456',
          lookupColumn: 'Status',
        },
        1,
      )

      expect(result).toStrictEqual({
        fileId: 'file123',
        tableId: 'table456',
        filters: [
          {
            lookupColumn: 'Status',
            lookupValue: '',
          },
        ],
      })
    })

    it('handles parameters with only lookupValue (no lookupColumn)', () => {
      const result = transformStepParameters(
        'getTableRow',
        {
          fileId: 'file123',
          tableId: 'table456',
          lookupValue: 'some value',
        },
        1,
      )

      expect(result).toStrictEqual({
        fileId: 'file123',
        tableId: 'table456',
        filters: [
          {
            lookupColumn: undefined,
            lookupValue: 'some value',
          },
        ],
      })
    })
  })

  describe('getLatestStepVersion', () => {
    it('returns 2 for actions with one transformer', () => {
      expect(getLatestStepVersion('getTableRow')).toBe(2)
      expect(getLatestStepVersion('getTableRows')).toBe(2)
      expect(getLatestStepVersion('updateTableRow')).toBe(2)
    })

    it('returns 1 for actions with no transformers', () => {
      expect(getLatestStepVersion('createTableRow')).toBe(1)
    })
  })

  describe('action routing', () => {
    it('transforms getTableRow action', () => {
      const result = transformStepParameters(
        'getTableRow',
        { lookupColumn: 'Email', lookupValue: 'test@example.com' },
        1,
      )

      expect(result).toHaveProperty('filters')
    })

    it('transforms getTableRows action', () => {
      const result = transformStepParameters(
        'getTableRows',
        { lookupColumn: 'Status', lookupValue: 'Active' },
        1,
      )

      expect(result).toHaveProperty('filters')
    })

    it('transforms updateTableRow action', () => {
      const result = transformStepParameters(
        'updateTableRow',
        { lookupColumn: 'ID', lookupValue: '123' },
        1,
      )

      expect(result).toHaveProperty('filters')
    })

    it('returns parameters unchanged for non-transformable actions', () => {
      const input = {
        fileId: 'file123',
        tableId: 'table456',
        lookupColumn: 'Email',
        lookupValue: 'test@example.com',
      }

      const result = transformStepParameters('someOtherAction', input, 1)

      expect(result).toStrictEqual(input)
      expect(result).not.toHaveProperty('filters')
    })
  })

  describe('real-world scenarios', () => {
    it('handles typical old Pipe from database', () => {
      const result = transformStepParameters(
        'getTableRow',
        {
          fileId: '01ABCDEFGHIJKLMNOPQRSTUVWXYZ',
          tableId: '{01ABCDEFGHIJKLMNOPQRSTUVWXYZ}',
          lookupColumn: 'Email Address',
          lookupValue: '{{1.email}}',
        },
        1,
      )

      expect(result).toStrictEqual({
        fileId: '01ABCDEFGHIJKLMNOPQRSTUVWXYZ',
        tableId: '{01ABCDEFGHIJKLMNOPQRSTUVWXYZ}',
        filters: [
          {
            lookupColumn: 'Email Address',
            lookupValue: '{{1.email}}',
          },
        ],
      })
    })

    it('handles new Pipe with filters (version 2, no transformation)', () => {
      const input = {
        fileId: '01ABCDEFGHIJKLMNOPQRSTUVWXYZ',
        tableId: '{01ABCDEFGHIJKLMNOPQRSTUVWXYZ}',
        filters: [
          {
            lookupColumn: 'Email Address',
            lookupValue: '{{1.email}}',
          },
        ],
      }

      const result = transformStepParameters('getTableRow', input, 2)

      expect(result).toStrictEqual(input)
    })

    it('handles update action with columnsToUpdate', () => {
      const result = transformStepParameters(
        'updateTableRow',
        {
          fileId: '01ABCDEFGHIJKLMNOPQRSTUVWXYZ',
          tableId: '{01ABCDEFGHIJKLMNOPQRSTUVWXYZ}',
          lookupColumn: 'ID',
          lookupValue: '{{1.id}}',
          columnsToUpdate: [
            {
              columnName: 'Status',
              value: 'Completed',
            },
            {
              columnName: 'Updated At',
              value: '{{1.timestamp}}',
            },
          ],
        },
        1,
      )

      expect(result).toStrictEqual({
        fileId: '01ABCDEFGHIJKLMNOPQRSTUVWXYZ',
        tableId: '{01ABCDEFGHIJKLMNOPQRSTUVWXYZ}',
        columnsToUpdate: [
          {
            columnName: 'Status',
            value: 'Completed',
          },
          {
            columnName: 'Updated At',
            value: '{{1.timestamp}}',
          },
        ],
        filters: [
          {
            lookupColumn: 'ID',
            lookupValue: '{{1.id}}',
          },
        ],
      })
    })

    it('handles special characters in lookup values', () => {
      const result = transformStepParameters(
        'getTableRow',
        {
          fileId: 'file123',
          tableId: 'table456',
          lookupColumn: 'Name',
          lookupValue: "O'Brien, Inc. & Co. <test@example.com>",
        },
        1,
      )

      expect((result.filters as IJSONObject[])?.[0]?.lookupValue).toBe(
        "O'Brien, Inc. & Co. <test@example.com>",
      )
    })

    it('handles numeric lookupValue', () => {
      const result = transformStepParameters(
        'getTableRow',
        {
          fileId: 'file123',
          tableId: 'table456',
          lookupColumn: 'Age',
          lookupValue: 42,
        },
        1,
      )

      expect(result).toStrictEqual({
        fileId: 'file123',
        tableId: 'table456',
        filters: [
          {
            lookupColumn: 'Age',
            lookupValue: 42,
          },
        ],
      })
    })
  })
})
