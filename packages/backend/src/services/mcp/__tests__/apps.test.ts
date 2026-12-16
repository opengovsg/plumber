import { beforeEach, describe, expect, it, vi } from 'vitest'

import { listAppsService } from '../apps'

const mocks = vi.hoisted(() => ({
  getAllLdFlags:
    vi.fn<(typeof import('@/helpers/launch-darkly'))['getAllLdFlags']>(),
  getRestrictedAppKeys:
    vi.fn<(typeof import('@/helpers/launch-darkly'))['getRestrictedAppKeys']>(),
}))

vi.mock('@/apps', () => ({
  default: {
    formsg: {
      key: 'formsg',
      name: 'FormSG',
      triggers: [
        {
          key: 'newSubmission',
          name: 'New Submission',
          description: 'Triggers on new form submission',
          arguments: [
            {
              key: 'formId',
              label: 'Form ID',
              type: 'string',
              required: true,
            },
            {
              key: 'nricFilter',
              label: 'NRIC Filter',
              type: 'dropdown',
              required: false,
              hiddenFromAiIf: { op: 'always_true' },
            },
          ],
        },
        {
          key: 'systemTrigger',
          name: 'System Trigger',
          description: 'Hidden trigger managed by the system',
          hiddenFromUser: true,
          arguments: [],
        },
      ],
      actions: [
        {
          key: 'mrfSubmission',
          name: 'New form response',
          description: 'Hidden action for a subsequent MRF submission',
          hiddenFromUser: true,
          arguments: [],
        },
      ],
    },
    slack: {
      key: 'slack',
      name: 'Slack',
      auth: {},
      triggers: [
        {
          key: 'noAuthTrigger',
          name: 'No Auth Trigger',
          description: 'A trigger that opts out of the app connection',
          noAuthRequired: true,
          arguments: [],
        },
      ],
      actions: [
        {
          key: 'sendMessage',
          name: 'Send Message',
          description: 'Send a message to a channel',
          arguments: [
            {
              key: 'channel',
              label: 'Channel',
              type: 'dropdown',
              source: { type: 'query' },
            },
            {
              key: 'message',
              label: 'Message',
              type: 'string',
              required: true,
            },
            {
              key: 'noKeySource',
              label: 'No Key Source',
              type: 'dropdown',
              source: {
                type: 'query',
                name: 'getDynamicData',
                arguments: [{ name: 'notKey', value: 'something' }],
              },
            },
          ],
        },
      ],
    },
    tiles: {
      key: 'tiles',
      name: 'Tiles',
      triggers: [],
      actions: [
        {
          key: 'updateSingleRow',
          name: 'Update Single Row',
          description: 'Updates a row in a tile',
          arguments: [
            {
              key: 'tableId',
              label: 'Select Tile',
              type: 'dropdown',
              required: true,
              source: {
                type: 'query',
                name: 'getDynamicData',
                arguments: [{ name: 'key', value: 'listTables' }],
              },
            },
            {
              key: 'rowId',
              label: 'Row',
              type: 'string',
              required: true,
              variableTypes: ['tile_row_id'],
              tabs: {
                key: 'lookupMode',
                value: 'byId',
                options: [
                  {
                    label: 'By row ID',
                    value: 'byId',
                    description: 'Matches the row with this ID.',
                  },
                  { label: 'By column value', value: 'byColumn' },
                ],
              },
            },
            {
              key: 'rowData',
              label: 'Row data',
              type: 'multirow-multicol',
              required: true,
              subFields: [
                {
                  key: 'columnId',
                  label: 'Column',
                  type: 'dropdown',
                  required: true,
                  source: {
                    type: 'query',
                    name: 'getDynamicData',
                    arguments: [
                      { name: 'key', value: 'listColumns' },
                      {
                        name: 'parameters.tableId',
                        value: '{parameters.tableId}',
                      },
                    ],
                  },
                },
                {
                  key: 'value',
                  label: 'Value',
                  type: 'string',
                  required: true,
                },
              ],
            },
          ],
        },
      ],
    },
    toolbox: {
      key: 'toolbox',
      name: 'Toolbox',
      triggers: [],
      actions: [
        {
          key: 'ifThen',
          name: 'If/Then',
          description: 'Conditional branching',
          arguments: [
            {
              key: 'branchName',
              label: 'Branch Name',
              type: 'string',
              required: true,
            },
            {
              key: 'depth',
              label: 'FILE A BUG IF YOU SEE THIS',
              type: 'string',
              required: false,
              hiddenIf: { op: 'always_true' },
            },
            {
              key: 'conditions',
              label: 'Conditions',
              type: 'grouped-multirow',
              required: true,
              description: 'OR-groups of AND-ed conditions',
              maxGroups: 10,
              maxRowsPerGroup: 10,
              subFields: [
                {
                  key: 'field',
                  label: 'Field',
                  type: 'string',
                  required: true,
                },
                {
                  key: 'text',
                  label: 'Value',
                  type: 'string',
                  required: true,
                },
              ],
            },
          ],
        },
      ],
    },
    gathersg: {
      key: 'gathersg',
      name: 'GatherSG',
      triggers: [],
      actions: [
        {
          key: 'tagOrUntagCase',
          name: 'Tag or Untag Case',
          description: 'Tag or untag a case',
          arguments: [
            {
              key: 'shouldTag',
              label: 'Tag or Untag',
              type: 'boolean-radio',
              required: true,
              options: [
                { label: 'Tag', value: true },
                { label: 'Untag', value: false },
              ],
            },
          ],
        },
      ],
    },
  },
}))

vi.mock('@/helpers/launch-darkly', () => ({
  getAllLdFlags: mocks.getAllLdFlags,
  getRestrictedAppKeys: mocks.getRestrictedAppKeys,
}))

describe(listAppsService, () => {
  const user = {
    id: '123',
    email: 'test@open.gov.sg',
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  }

  beforeEach(() => {
    mocks.getAllLdFlags.mockResolvedValue({})
    mocks.getRestrictedAppKeys.mockReturnValue([])
  })

  it('returns visible apps with triggers and actions', async () => {
    const apps = await listAppsService(user)
    // toolbox excluded by default; formsg + slack + tiles + gathersg returned
    expect(apps).toHaveLength(4)
    const formsg = apps.find((a) => a.key === 'formsg')
    expect(formsg?.triggers).toHaveLength(1)
    expect(formsg?.actions).toHaveLength(0)
    const slack = apps.find((a) => a.key === 'slack')
    expect(slack?.triggers).toHaveLength(1)
    expect(slack?.actions).toHaveLength(1)
  })

  it('sets requiresConnection on a trigger/action based on whether its app has auth', async () => {
    const apps = await listAppsService(user)
    const slack = apps.find((a) => a.key === 'slack')
    const formsg = apps.find((a) => a.key === 'formsg')
    expect(slack?.actions[0].requiresConnection).toBe(true)
    expect(formsg?.triggers[0].requiresConnection).toBe(false)
  })

  it('sets requiresConnection to false for a trigger/action that opts out via noAuthRequired, even when its app has auth', async () => {
    const apps = await listAppsService(user)
    const slack = apps.find((a) => a.key === 'slack')
    // slack has auth configured, but this trigger opts out individually —
    // its sibling action (sendMessage) still requires a connection.
    expect(slack?.triggers[0].requiresConnection).toBe(false)
    expect(slack?.actions[0].requiresConnection).toBe(true)
  })

  it('serializes static dropdown options', async () => {
    const apps = await listAppsService(user)
    const slack = apps.find((a) => a.key === 'slack')

    const channelField = slack?.actions[0].fields.find(
      (f) => f.key === 'channel',
    )

    // source with no arguments — not a getDynamicData source, no isDynamic
    expect(channelField?.options).toBeUndefined()
    expect(channelField?.isDynamic).toBeUndefined()
  })

  describe('dynamic dropdown fields', () => {
    it('exposes dynamicDataKey for a dropdown with getDynamicData source (no cascading deps)', async () => {
      const apps = await listAppsService(user)
      const tiles = apps.find((a) => a.key === 'tiles')

      const tableIdField = tiles?.actions[0].fields.find(
        (f) => f.key === 'tableId',
      )

      expect(tableIdField?.isDynamic).toBe(true)
      expect(tableIdField?.dynamicDataKey).toBe('listTables')
      expect(tableIdField?.dynamicDataParameters).toBeUndefined()
      expect(tableIdField?.options).toBeUndefined()
    })

    it('exposes dynamicDataKey and dynamicDataParameters for a cascading dropdown', async () => {
      const apps = await listAppsService(user)
      const tiles = apps.find((a) => a.key === 'tiles')

      const rowDataField = tiles?.actions[0].fields.find(
        (f) => f.key === 'rowData',
      )

      const columnIdField = rowDataField?.subFields?.find(
        (f) => f.key === 'columnId',
      )

      expect(columnIdField?.isDynamic).toBe(true)
      expect(columnIdField?.dynamicDataKey).toBe('listColumns')
      expect(columnIdField?.dynamicDataParameters).toStrictEqual({
        tableId: '{parameters.tableId}',
      })
      expect(columnIdField?.options).toBeUndefined()
    })

    it('serializes subFields on compound fields', async () => {
      const apps = await listAppsService(user)
      const tiles = apps.find((a) => a.key === 'tiles')

      const rowDataField = tiles?.actions[0].fields.find(
        (f) => f.key === 'rowData',
      )

      expect(rowDataField?.subFields).toHaveLength(2)
      const valueField = rowDataField?.subFields?.find((f) => f.key === 'value')
      expect(valueField?.type).toBe('string')
      expect(valueField?.isDynamic).toBeUndefined()
    })

    it('leaves source-less dynamic dropdown without isDynamic (no source.arguments)', async () => {
      const apps = await listAppsService(user)
      const slack = apps.find((a) => a.key === 'slack')

      const channelField = slack?.actions[0].fields.find(
        (f) => f.key === 'channel',
      )

      expect(channelField?.isDynamic).toBeUndefined()
      expect(channelField?.dynamicDataKey).toBeUndefined()
    })

    it('does not set isDynamic when source has arguments but no key argument', async () => {
      const apps = await listAppsService(user)
      const slack = apps.find((a) => a.key === 'slack')

      const field = slack?.actions[0].fields.find(
        (f) => f.key === 'noKeySource',
      )

      expect(field?.isDynamic).toBeUndefined()
      expect(field?.dynamicDataKey).toBeUndefined()
    })
  })

  describe('hiddenFromUser filtering', () => {
    it('excludes a hiddenFromUser action entirely, not just its fields', async () => {
      const apps = await listAppsService(user)
      const formsg = apps.find((a) => a.key === 'formsg')
      expect(formsg?.actions).toHaveLength(0)
      expect(
        formsg?.actions.find((a) => a.key === 'mrfSubmission'),
      ).toBeUndefined()
    })

    it('excludes a hiddenFromUser trigger and keeps the visible one', async () => {
      const apps = await listAppsService(user)
      const formsg = apps.find((a) => a.key === 'formsg')
      expect(formsg?.triggers.map((t) => t.key)).toStrictEqual([
        'newSubmission',
      ])
    })
  })

  describe('hidden field filtering', () => {
    it('omits fields with hiddenFromAiIf always_true', async () => {
      const apps = await listAppsService(user)
      const formsg = apps.find((a) => a.key === 'formsg')
      const fieldKeys = formsg?.triggers[0].fields.map((f) => f.key)
      expect(fieldKeys).toStrictEqual(['formId'])
      expect(fieldKeys).not.toContain('nricFilter')
    })

    it('omits fields with hiddenIf always_true', async () => {
      mocks.getAllLdFlags.mockResolvedValue({ app_toolbox: true })
      const apps = await listAppsService(user)
      const toolbox = apps.find((a) => a.key === 'toolbox')
      const fieldKeys = toolbox?.actions[0].fields.map((f) => f.key)
      expect(fieldKeys).toStrictEqual(['branchName', 'conditions'])
      expect(fieldKeys).not.toContain('depth')
    })
  })

  describe('grouped-multirow fields', () => {
    it('serializes subFields, maxGroups, and maxRowsPerGroup', async () => {
      mocks.getAllLdFlags.mockResolvedValue({ app_toolbox: true })
      const apps = await listAppsService(user)
      const toolbox = apps.find((a) => a.key === 'toolbox')

      const conditionsField = toolbox?.actions[0].fields.find(
        (f) => f.key === 'conditions',
      )

      expect(conditionsField?.maxGroups).toBe(10)
      expect(conditionsField?.maxRowsPerGroup).toBe(10)
      expect(conditionsField?.subFields).toHaveLength(2)
      expect(conditionsField?.subFields?.map((f) => f.key)).toStrictEqual([
        'field',
        'text',
      ])
    })
  })

  describe('variableTypes', () => {
    it('exposes variableTypes when the field declares them', async () => {
      const apps = await listAppsService(user)
      const tiles = apps.find((a) => a.key === 'tiles')
      const rowIdField = tiles?.actions[0].fields.find((f) => f.key === 'rowId')
      expect(rowIdField?.variableTypes).toStrictEqual(['tile_row_id'])
    })

    it('omits variableTypes when the field does not declare them', async () => {
      const apps = await listAppsService(user)
      const tiles = apps.find((a) => a.key === 'tiles')

      const tableIdField = tiles?.actions[0].fields.find(
        (f) => f.key === 'tableId',
      )

      expect(tableIdField?.variableTypes).toBeUndefined()
    })
  })

  describe('tabbed fields', () => {
    it('serializes the tab key, default and options with descriptions', async () => {
      const apps = await listAppsService(user)
      const tiles = apps.find((a) => a.key === 'tiles')
      const rowIdField = tiles?.actions[0].fields.find((f) => f.key === 'rowId')
      expect(rowIdField?.tabs).toEqual({
        key: 'lookupMode',
        defaultValue: 'byId',
        options: [
          {
            label: 'By row ID',
            value: 'byId',
            description: 'Matches the row with this ID.',
          },
          { label: 'By column value', value: 'byColumn' },
        ],
      })
    })

    it('omits tabs when the field does not declare them', async () => {
      const apps = await listAppsService(user)
      const tiles = apps.find((a) => a.key === 'tiles')
      const tableIdField = tiles?.actions[0].fields.find(
        (f) => f.key === 'tableId',
      )
      expect(tableIdField?.tabs).toBeUndefined()
    })
  })

  describe('boolean-radio fields', () => {
    it('serializes custom options with stringified values', async () => {
      const apps = await listAppsService(user)
      const gathersg = apps.find((a) => a.key === 'gathersg')

      const shouldTagField = gathersg?.actions[0].fields.find(
        (f) => f.key === 'shouldTag',
      )

      expect(shouldTagField?.options).toStrictEqual([
        { label: 'Tag', value: 'true' },
        { label: 'Untag', value: 'false' },
      ])
    })
  })

  it('includes required flag on fields', async () => {
    const apps = await listAppsService(user)
    const formsg = apps.find((a) => a.key === 'formsg')

    const formIdField = formsg?.triggers[0].fields.find(
      (f) => f.key === 'formId',
    )

    expect(formIdField?.required).toBe(true)
  })

  describe('LD flag filtering', () => {
    it('excludes app when getRestrictedAppKeys includes it', async () => {
      mocks.getRestrictedAppKeys.mockReturnValue(['formsg'])
      const apps = await listAppsService(user)
      expect(apps.find((a) => a.key === 'formsg')).toBeUndefined()
      expect(apps.find((a) => a.key === 'slack')).toBeDefined()
    })

    it('excludes toolbox by default when app_toolbox flag is absent', async () => {
      const apps = await listAppsService(user)
      expect(apps.find((a) => a.key === 'toolbox')).toBeUndefined()
    })

    it('excludes toolbox when app_toolbox is false', async () => {
      mocks.getAllLdFlags.mockResolvedValue({ app_toolbox: false })
      const apps = await listAppsService(user)
      expect(apps.find((a) => a.key === 'toolbox')).toBeUndefined()
    })

    it('includes toolbox when app_toolbox is true', async () => {
      mocks.getAllLdFlags.mockResolvedValue({ app_toolbox: true })
      const apps = await listAppsService(user)
      expect(apps.find((a) => a.key === 'toolbox')).toBeDefined()
    })

    it('excludes action when app_${appKey}_action_${actionKey} is false', async () => {
      mocks.getAllLdFlags.mockResolvedValue({
        app_slack_action_sendMessage: false,
      })
      const apps = await listAppsService(user)
      const slack = apps.find((a) => a.key === 'slack')
      expect(slack?.actions).toHaveLength(0)
    })

    it('excludes trigger when app_${appKey}_trigger_${triggerKey} is false', async () => {
      mocks.getAllLdFlags.mockResolvedValue({
        app_formsg_trigger_newSubmission: false,
      })
      const apps = await listAppsService(user)
      const formsg = apps.find((a) => a.key === 'formsg')
      expect(formsg?.triggers).toHaveLength(0)
    })
  })
})
