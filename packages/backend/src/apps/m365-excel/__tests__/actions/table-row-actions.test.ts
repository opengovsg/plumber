import type { IGlobalVariable } from '@plumber/types'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

// Avoid cyclic imports when loading the m365-excel actions
import '@/apps'
import { getM365TenantInfo } from '@/config/app-env-vars/m365'
import StepError from '@/errors/step'
import createHttpClient from '@/helpers/http-client'
import { errorOnUnhandledInternetRequest } from '@/test/msw/unhandled-frame'

import getTableRowAction from '../../actions/get-table-row'
import getTableRowsAction from '../../actions/get-table-rows'
import updateTableRowAction from '../../actions/update-table-row'
import { TEST_STEP_MAX_COLUMNS } from '../../common/constants'
import { clearSessionIdFromRedis } from '../../common/workbook-session/redis'

const mocks = vi.hoisted(() => ({
  getTopNTableRows:
    vi.fn<(typeof import('../../common/get-top-n-table-rows'))['default']>(),
}))

vi.mock(import('../../common/get-top-n-table-rows'), () => ({
  default: mocks.getTopNTableRows,
}))

// The shared-file check reads the pipe's collaborators from the database, which these tests do not cover.
vi.mock(import('../../common/flow-shared-files'), () => ({
  validateFileSharedWithFlow:
    vi.fn<
      (typeof import('../../common/flow-shared-files'))['validateFileSharedWithFlow']
    >(),
}))

vi.mock(import('../../FOR_RELEASE_PERIOD_ONLY'), () => ({
  RATE_LIMIT_FOR_RELEASE_ONLY_REMOVE_AFTER_JULY_2024:
    vi.fn<
      (typeof import('../../FOR_RELEASE_PERIOD_ONLY'))['RATE_LIMIT_FOR_RELEASE_ONLY_REMOVE_AFTER_JULY_2024']
    >(),
}))

const COLUMNS = ['Name', 'Age']

const USER_EMAIL = 'tester@open.gov.sg'
const PLUMBER_FOLDER_ID = 'FOLDER'
const TENANT = getM365TenantInfo('sg-govt')

const GRAPH_FILE_URL =
  'https://graph.microsoft.com/v1.0/sites/:sharePointSiteId/drive/items/:fileId'

const makeGlobalVariable = (
  parameters: Record<string, unknown>,
  testRun = false,
): IGlobalVariable => {
  const $ = {
    user: { email: USER_EMAIL },
    auth: { data: { tenantKey: 'sg-govt', folderId: PLUMBER_FOLDER_ID } },
    flow: { id: 'flow-id' },
    step: { id: 'step-id', appKey: 'm365-excel', parameters },
    execution: { id: 'execution-id', testRun },
    setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
  } as unknown as IGlobalVariable

  $.http = createHttpClient({
    $,
    baseURL: 'https://graph.microsoft.com',
    beforeRequest: [],
  })

  return $
}

let rowUpdates: number

// A file in the user's Plumber folder that they can write to, with an allowed sensitivity label.
const graphServer = setupServer(
  http.get(`${GRAPH_FILE_URL}/`, () =>
    HttpResponse.json({
      sensitivityLabel: { id: [...TENANT.allowedSensitivityLabelGuids][0] },
      parentReference: {
        driveType: 'documentLibrary',
        id: PLUMBER_FOLDER_ID,
        siteId: TENANT.sharePointSiteId,
      },
      permissions: [
        { roles: ['write'], grantedToV2: { user: { email: USER_EMAIL } } },
      ],
    }),
  ),
  http.post(`${GRAPH_FILE_URL}/workbook/createSession`, () =>
    HttpResponse.json({ id: 'session-id' }),
  ),
)

const answerRowUpdate = (values: string[][]) =>
  http.patch(
    `${GRAPH_FILE_URL}/workbook/tables/:tableId/rows/:rowAddress`,
    () => {
      rowUpdates += 1

      return HttpResponse.json({ values })
    },
  )

const lookupParameters = {
  fileId: 'file-1',
  tableId: '{table-1}',
  filters: [{ lookupColumn: 'Name', lookupValue: 'Alice' }],
}

const catchStepError = async (
  promise: Promise<unknown>,
): Promise<StepError> => {
  const error = await promise.then(
    (): unknown => undefined,
    (error_: unknown): unknown => error_,
  )

  expect(error).toBeInstanceOf(StepError)

  return error as StepError
}

const registerGraphHooks = () => {
  beforeAll(() => {
    graphServer.listen({
      onUnhandledFrame: (unhandled) =>
        errorOnUnhandledInternetRequest(unhandled),
    })
  })

  beforeEach(() => {
    vi.resetAllMocks()
    rowUpdates = 0
    graphServer.use(answerRowUpdate([['Alice', '31']]))
    mocks.getTopNTableRows.mockResolvedValue({
      columns: COLUMNS,
      rows: [['Alice', '30']],
      headerSheetRowIndex: 0,
    })
  })

  afterEach(async () => {
    graphServer.resetHandlers()
    await clearSessionIdFromRedis(TENANT, 'file-1')
  })

  afterAll(() => {
    graphServer.close()
  })
}

describe('getTableRows', () => {
  registerGraphHooks()

  it('throws a config StepError on invalid parameters', async () => {
    const error = await catchStepError(
      getTableRowsAction.run!(
        makeGlobalVariable({ ...lookupParameters, filters: [] }),
      ),
    )

    expect(error.kind).toBe('config')
  })

  it('throws a config StepError when a test run reads a table with too many columns', async () => {
    mocks.getTopNTableRows.mockResolvedValue({
      columns: Array.from(
        { length: TEST_STEP_MAX_COLUMNS + 1 },
        (_, i) => `Column ${i}`,
      ),
      rows: [],
      headerSheetRowIndex: 0,
    })

    const error = await catchStepError(
      getTableRowsAction.run!(makeGlobalVariable(lookupParameters, true)),
    )

    expect(error.kind).toBe('config')
    expect(error.message).toContain(
      `Your Excel table has more than ${TEST_STEP_MAX_COLUMNS} columns.`,
    )
  })

  it('throws a config StepError when the lookup column does not exist', async () => {
    const error = await catchStepError(
      getTableRowsAction.run!(
        makeGlobalVariable({
          ...lookupParameters,
          filters: [{ lookupColumn: 'Missing', lookupValue: 'x' }],
        }),
      ),
    )

    expect(error.kind).toBe('config')
    expect(error.message).toContain('does not exist in your table.')
  })
})

describe('getTableRow', () => {
  registerGraphHooks()

  it('throws a config StepError on invalid parameters', async () => {
    const error = await catchStepError(
      getTableRowAction.run!(
        makeGlobalVariable({ ...lookupParameters, tableId: 'bad' }),
      ),
    )

    expect(error.kind).toBe('config')
  })
})

describe('updateTableRow', () => {
  registerGraphHooks()

  const updateParameters = {
    ...lookupParameters,
    columnsToUpdate: [{ columnName: 'Age', value: '31' }],
  }

  it('throws a config StepError on invalid parameters', async () => {
    const error = await catchStepError(
      updateTableRowAction.run!(
        makeGlobalVariable({ ...updateParameters, columnsToUpdate: [] }),
      ),
    )

    expect(error.kind).toBe('config')
  })

  it('throws a config StepError when a column to update does not exist', async () => {
    const error = await catchStepError(
      updateTableRowAction.run!(
        makeGlobalVariable({
          ...updateParameters,
          columnsToUpdate: [{ columnName: 'Missing', value: 'x' }],
        }),
      ),
    )

    expect(error.kind).toBe('config')
    expect(error.message).toContain('does not exist in your table.')
    expect(rowUpdates).toBe(0)
  })

  it('throws an internal StepError when Graph returns an unexpected row after the update', async () => {
    graphServer.use(answerRowUpdate([]))

    const error = await catchStepError(
      updateTableRowAction.run!(makeGlobalVariable(updateParameters)),
    )

    expect(error.kind).toBe('internal')
    expect(error.message).toContain('Received invalid row data after update')
  })
})
