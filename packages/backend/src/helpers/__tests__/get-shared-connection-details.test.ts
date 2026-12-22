import type { IStep } from '@plumber/types'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'

import App from '@/models/app'
import { recordModelQueries } from '@/test/record-queries'
import type { QueryRecording, RecordedQuery } from '@/test/record-queries'

import { getConnectionDetails } from '../get-shared-connection-details'

vi.mock('@/models/app')

const SELECT_CONNECTIONS = 'select id from connections '
const SELECT_TABLES = 'select id from table_metadata '

// Answers an id lookup with the bound ids found in `existing`, or with every bound id.
const answerIdLookup = (
  { bindings }: RecordedQuery,
  existing: string[] | undefined,
) => ({
  rows: z
    .array(z.string())
    .parse(bindings)
    .filter((id) => existing?.includes(id) ?? true)
    .map((id) => ({ id })),
})

describe(getConnectionDetails, () => {
  let modelQueries: QueryRecording
  // The ids still in the database. Undefined means every requested id exists.
  let existingConnectionIds: string[] | undefined
  let existingTableIds: string[] | undefined

  const queriesStartingWith = (prefix: string) =>
    modelQueries.queries
      .filter(({ statement }) => statement.startsWith(prefix))
      .map(({ bindings }) => bindings)

  beforeEach(() => {
    vi.clearAllMocks()
    existingConnectionIds = undefined
    existingTableIds = undefined
    modelQueries = recordModelQueries((query) => {
      if (query.statement.startsWith(SELECT_CONNECTIONS)) {
        return answerIdLookup(query, existingConnectionIds)
      }

      if (query.statement.startsWith(SELECT_TABLES)) {
        return answerIdLookup(query, existingTableIds)
      }
    })

    // Default mock: all apps have connections (matches pre-existing behavior)
    vi.mocked(App.getAllAppsWithConnections).mockResolvedValue(
      fromPartial([
        { key: 'aisay', auth: {} },
        { key: 'custom-api', auth: {} },
        { key: 'formsg', auth: {} },
        { key: 'slack', auth: {} },
        { key: 'lettersg', auth: {} },
        { key: 'm365-excel', auth: {} },
        { key: 'paysg', auth: {} },
        { key: 'postman-sms', auth: {} },
        { key: 'slack', auth: {} },
        { key: 'telegram-bot', auth: {} },
      ]),
    )
  })

  afterEach(() => {
    modelQueries.restore()
  })

  const createMockStep = (overrides: Partial<IStep> = {}): IStep => ({
    id: 'step-1',
    flowId: 'flow-1',
    appKey: 'slack',
    type: 'action',
    connectionId: undefined,
    status: 'completed',
    position: 1,
    parameters: {},
    connection: undefined,
    flow: fromPartial({}),
    executionSteps: [],
    config: {},
    iconUrl: 'https://example.com/icon.svg',
    webhookUrl: 'https://example.com/webhook',
    createdAt: '2023-01-01T00:00:00Z',
    ...overrides,
  })

  it('should not include any metadata for apps without connection fields', async () => {
    const steps: IStep[] = [
      createMockStep({
        appKey: 'aisay',
        connectionId: 'aisay-connection-id',
        parameters: { someParam: 'value' },
      }),
      createMockStep({
        appKey: 'custom-api',
        connectionId: 'custom-api-connection-id',
        parameters: { anotherParam: 'value2' },
      }),
      createMockStep({
        appKey: 'formsg',
        connectionId: 'formsg-connection-id',
        parameters: { formParam: 'value3' },
      }),
    ]

    const result = await getConnectionDetails(steps)

    // Should return empty object since none of these apps have parameterKey defined
    expect(result).toStrictEqual({
      connection: {
        'aisay-connection-id': {},
        'custom-api-connection-id': {},
        'formsg-connection-id': {},
      },
      table: [],
    })
  })

  it('should not include metadata for apps without connection fields', async () => {
    const steps: IStep[] = [
      createMockStep({
        appKey: 'paysg',
        connectionId: 'paysg-connection-id',
        parameters: {
          fileId: 'file-123',
          channel: 'general',
          templateId: 'template-456',
        },
      }),
    ]

    const result = await getConnectionDetails(steps)

    // Should return empty object since paysg has empty APP_CONNECTION_FIELDS
    expect(result).toStrictEqual({
      connection: {
        'paysg-connection-id': {},
      },
      table: [],
    })
  })

  it('should include metadata for apps with parameterKey defined', async () => {
    const steps: IStep[] = [
      createMockStep({
        appKey: 'slack',
        connectionId: 'slack-connection-id',
        parameters: { channel: 'general' },
      }),
      createMockStep({
        appKey: 'telegram-bot',
        connectionId: 'telegram-connection-id',
        parameters: { chatId: 'random' },
      }),
    ]

    const result = await getConnectionDetails(steps)

    expect(result).toStrictEqual({
      connection: {
        'slack-connection-id': {},
        'telegram-connection-id': {},
      },
      table: [],
    })
  })

  it('should handle multiple connections with different parameter keys', async () => {
    const steps: IStep[] = [
      createMockStep({
        appKey: 'slack',
        connectionId: 'slack-connection-id',
        parameters: { channel: 'general' },
      }),
      createMockStep({
        appKey: 'm365-excel',
        connectionId: 'm365-excel-connection-id',
        parameters: { fileId: 'file-123' },
      }),
      createMockStep({
        appKey: 'lettersg',
        connectionId: 'lettersg-connection-id',
        parameters: { templateId: 'template-456' },
      }),
    ]

    const result = await getConnectionDetails(steps)

    expect(result).toStrictEqual({
      connection: {
        'slack-connection-id': {},
        'm365-excel-connection-id': {
          fileId: ['file-123'],
        },
        'lettersg-connection-id': {},
      },
      table: [],
    })
  })

  it('should not include duplicate parameter values for the same connection', async () => {
    const steps: IStep[] = [
      createMockStep({
        appKey: 'slack',
        connectionId: 'slack-connection-id',
        parameters: { channel: 'general' },
      }),
      createMockStep({
        appKey: 'slack',
        connectionId: 'slack-connection-id',
        parameters: { channel: 'general' }, // duplicate
      }),
      createMockStep({
        appKey: 'slack',
        connectionId: 'slack-connection-id',
        parameters: { channel: 'random' },
      }),
    ]

    const result = await getConnectionDetails(steps)

    expect(result).toStrictEqual({
      connection: {
        'slack-connection-id': {},
      },
      table: [],
    })
  })

  it('should handle steps without connectionId', async () => {
    const steps: IStep[] = [
      createMockStep({
        appKey: 'formatter',
        connectionId: undefined,
        parameters: { channel: 'general' },
      }),
      createMockStep({
        appKey: 'custom-api',
        connectionId: undefined,
        parameters: { channel: 'random' },
      }),
    ]

    const result = await getConnectionDetails(steps)

    expect(result).toStrictEqual({
      connection: {},
      table: [],
    })
  })

  it('should handle steps with missing parameter values', async () => {
    const steps: IStep[] = [
      createMockStep({
        appKey: 'slack',
        connectionId: 'slack-connection-id',
        parameters: { channel: null },
      }),
      createMockStep({
        appKey: 'slack',
        connectionId: 'slack-connection-id',
        parameters: { channel: '' },
      }),
    ]

    const result = await getConnectionDetails(steps)

    expect(result).toStrictEqual({
      connection: {
        'slack-connection-id': {},
      },
      table: [],
    })
  })

  describe('special case: Tiles', () => {
    it('should use tableId for tiles app regardless of connectionId', async () => {
      const steps: IStep[] = [
        createMockStep({
          appKey: 'tiles',
          parameters: { tableId: 'table-123' },
        }),
        createMockStep({
          appKey: 'tiles',
          parameters: { tableId: 'table-456' },
        }),
      ]

      const result = await getConnectionDetails(steps)

      expect(result).toStrictEqual({
        connection: {},
        table: ['table-123', 'table-456'],
      })
    })

    it('should handle tiles step with empty parameters', async () => {
      const steps: IStep[] = [
        createMockStep({
          appKey: 'tiles',
          parameters: {},
        }),
      ]

      const result = await getConnectionDetails(steps)

      expect(result).toStrictEqual({
        connection: {},
        table: [],
      })
    })

    it('should not include duplicate tableIds for tiles', async () => {
      const steps: IStep[] = [
        createMockStep({
          appKey: 'tiles',
          connectionId: undefined,
          parameters: { tableId: 'table-123' },
        }),
        createMockStep({
          appKey: 'tiles',
          connectionId: undefined,
          parameters: { tableId: 'table-123' }, // duplicate
        }),
        createMockStep({
          appKey: 'tiles',
          connectionId: undefined,
          parameters: { tableId: 'table-456' },
        }),
      ]

      const result = await getConnectionDetails(steps)

      expect(result).toStrictEqual({
        connection: {},
        table: ['table-123', 'table-456'],
      })
    })

    it('should not include connection ids for Tiles steps', async () => {
      const steps: IStep[] = [
        createMockStep({
          appKey: 'tiles',
          connectionId: 'tiles-connection-id',
          parameters: { tableId: 'table-123' },
        }),
        createMockStep({
          appKey: 'tiles',
          parameters: { tableId: 'table-456' },
        }),
      ]

      const result = await getConnectionDetails(steps)

      expect(result).toStrictEqual({
        connection: {},
        table: ['table-123', 'table-456'],
      })
    })
  })

  describe('mixed scenarios', () => {
    beforeEach(() => {
      vi.clearAllMocks()
    })

    it('should filter out deleted connections', async () => {
      const steps: IStep[] = [
        createMockStep({
          appKey: 'slack',
          connectionId: 'existing-connection-id',
          parameters: { channel: 'general' },
        }),
        createMockStep({
          appKey: 'slack',
          connectionId: 'deleted-connection-id',
          parameters: { channel: 'random' },
        }),
        createMockStep({
          appKey: 'm365-excel',
          connectionId: 'deleted-excel-connection-id',
          parameters: { fileId: 'file-123' },
        }),
      ]

      // Only the existing connection is still in the database
      existingConnectionIds = ['existing-connection-id']

      const result = await getConnectionDetails(steps)

      // Should only include the existing connection
      expect(result).toStrictEqual({
        connection: {
          'existing-connection-id': {},
        },
        table: [],
      })

      // Verify that the connections lookup was made with the correct connection IDs
      expect(queriesStartingWith(SELECT_CONNECTIONS)).toStrictEqual([
        [
          'existing-connection-id',
          'deleted-connection-id',
          'deleted-excel-connection-id',
        ],
      ])
    })

    it('should filter out deleted tables', async () => {
      const steps: IStep[] = [
        createMockStep({
          appKey: 'tiles',
          parameters: { tableId: 'existing-table-id' },
        }),
        createMockStep({
          appKey: 'tiles',
          parameters: { tableId: 'deleted-table-id' },
        }),
        createMockStep({
          appKey: 'tiles',
          parameters: { tableId: 'another-deleted-table-id' },
        }),
      ]

      // Only the existing table is still in the database
      existingTableIds = ['existing-table-id']

      const result = await getConnectionDetails(steps)

      // Should only include the existing table
      expect(result).toStrictEqual({
        connection: {},
        table: ['existing-table-id'],
      })

      // Verify that the tables lookup was made
      expect(queriesStartingWith(SELECT_TABLES)).toStrictEqual([
        ['existing-table-id', 'deleted-table-id', 'another-deleted-table-id'],
      ])
    })

    it('should filter out both deleted connections and deleted tables', async () => {
      const steps: IStep[] = [
        createMockStep({
          appKey: 'slack',
          connectionId: 'existing-connection-id',
          parameters: { channel: 'general' },
        }),
        createMockStep({
          appKey: 'slack',
          connectionId: 'deleted-connection-id',
          parameters: { channel: 'random' },
        }),
        createMockStep({
          appKey: 'tiles',
          parameters: { tableId: 'existing-table-id' },
        }),
        createMockStep({
          appKey: 'tiles',
          parameters: { tableId: 'deleted-table-id' },
        }),
      ]

      // Only the existing connection and table are still in the database
      existingConnectionIds = ['existing-connection-id']
      existingTableIds = ['existing-table-id']

      const result = await getConnectionDetails(steps)

      // Should only include the existing connection and table
      expect(result).toStrictEqual({
        connection: {
          'existing-connection-id': {},
        },
        table: ['existing-table-id'],
      })

      // Verify that both lookups were made
      expect(queriesStartingWith(SELECT_CONNECTIONS)).toStrictEqual([
        ['existing-connection-id', 'deleted-connection-id'],
      ])
      expect(queriesStartingWith(SELECT_TABLES)).toStrictEqual([
        ['existing-table-id', 'deleted-table-id'],
      ])
    })

    it('should handle mix of apps with and without parameterKey defined', async () => {
      const steps: IStep[] = [
        // Apps with empty APP_CONNECTION_FIELDS
        createMockStep({
          appKey: 'aisay',
          connectionId: 'aisay-connection-id',
          parameters: { someParam: 'value' },
        }),
        createMockStep({
          appKey: 'custom-api',
          connectionId: 'custom-api-connection-id',
          parameters: { anotherParam: 'value2' },
        }),
        // Apps with parameterKey defined
        createMockStep({
          appKey: 'slack',
          connectionId: 'slack-connection-id',
          parameters: { channel: 'general' },
        }),
        createMockStep({
          appKey: 'm365-excel',
          connectionId: 'm365-excel-connection-id',
          parameters: { fileId: 'file-123' },
        }),
        // Tiles app
        createMockStep({
          appKey: 'tiles',
          parameters: { tableId: 'table-123' },
        }),
      ]

      const result = await getConnectionDetails(steps)

      expect(result).toStrictEqual({
        connection: {
          'aisay-connection-id': {},
          'custom-api-connection-id': {},
          'slack-connection-id': {},
          'm365-excel-connection-id': {
            fileId: ['file-123'],
          },
        },
        table: ['table-123'],
      })
    })

    it('should handle empty steps array', async () => {
      const result = await getConnectionDetails([])
      expect(result).toStrictEqual({
        connection: {},
        table: [],
      })
    })

    it('should handle steps with unknown appKey', async () => {
      const steps: IStep[] = [
        createMockStep({
          appKey: 'unknown-app',
          connectionId: 'unknown-app-connection-id',
          parameters: { someParam: 'value' },
        }),
      ]

      const result = await getConnectionDetails(steps)

      // Should return empty object since unknown app is not a valid app
      expect(result).toStrictEqual({
        connection: {},
        table: [],
      })
    })
  })
})
