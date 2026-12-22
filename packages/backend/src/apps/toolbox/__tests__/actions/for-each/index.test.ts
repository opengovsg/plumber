import type { IGlobalVariable } from '@plumber/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ProcessedColumn } from '@/apps/toolbox/common/get-for-each-variables'
import {
  isCheckboxItems,
  processItems,
} from '@/apps/toolbox/common/get-for-each-variables'
import StepError from '@/errors/step'
import logger from '@/helpers/logger'
import ExecutionStep from '@/models/execution-step'

import action from '../../../actions/for-each'
import {
  FOR_EACH_INPUT_SOURCE,
  FOR_EACH_ITERATION_KEY,
  FOR_EACH_MAX_COLUMNS,
} from '../../../common/constants'

const lastExecutionStep = (fields: Pick<ExecutionStep, 'dataOut'>) =>
  ExecutionStep.fromJson(
    { stepId: 'for-each', status: 'success', ...fields },
    { skipValidation: true },
  )

const mocks = vi.hoisted(() => ({
  setActionItem: vi.fn<IGlobalVariable['setActionItem']>(),
}))

vi.mock('@/apps/toolbox/common/get-for-each-variables', () => ({
  isCheckboxItems:
    vi.fn<
      (typeof import('@/apps/toolbox/common/get-for-each-variables'))['isCheckboxItems']
    >(),
  processItems:
    vi.fn<
      (typeof import('@/apps/toolbox/common/get-for-each-variables'))['processItems']
    >(),
}))

const mockedIsCheckboxItems = vi.mocked(isCheckboxItems)
const mockedProcessItems = vi.mocked(processItems)

const MOCK_FLOW = [
  {
    id: 'trigger',
    appKey: 'formsg',
    key: 'newSubmission',
    position: 1,
  },
  {
    id: 'test-step',
    appKey: 'tiles',
    key: 'findMultipleRows',
    position: 2,
  },
  {
    id: 'for-each',
    appKey: 'toolbox',
    key: action.key,
    position: 3,
  },
  {
    id: 'for-each-action',
    appKey: 'postman',
    key: 'sendTransactionalEmail',
    position: 4,
  },
]

const VALID_TABLE_DATA = {
  rows: [
    {
      data: {
        col1: 'value1',
        col2: 'value2',
      },
      rowId: 'row-1',
    },
    {
      data: {
        col1: 'value3',
        col2: 'value4',
      },
      rowId: 'row-2',
    },
  ],
  columns: [
    {
      id: 'col1',
      name: 'Column 1',
      value: 'col1-value',
    },
    {
      id: 'col2',
      name: 'Column 2',
      value: 'col2-value',
    },
  ],
  inputSource: FOR_EACH_INPUT_SOURCE.TILES,
}

const PROCESSED_COLUMNS: Record<string, ProcessedColumn> = Object.fromEntries(
  VALID_TABLE_DATA.columns.map((column, index) => [
    column.id,
    { ...column, order: index + 1 },
  ]),
)

describe('For each action', () => {
  let $: IGlobalVariable

  beforeEach(() => {
    vi.clearAllMocks()

    $ = {
      flow: {
        id: 'fake-pipe',
        steps: MOCK_FLOW,
      },
      step: {
        id: 'for-each',
        appKey: 'toolbox',
        key: action.key,
        position: 3,
        parameters: {},
      },
      app: {
        name: 'Toolbox',
      },
      execution: {
        testRun: false,
      },
      getLastExecutionStep: vi.fn<IGlobalVariable['getLastExecutionStep']>(),
      setActionItem: mocks.setActionItem,
    } as unknown as IGlobalVariable
  })

  afterEach(() => {
    vi.clearAllMocks()
    vi.restoreAllMocks()
  })

  describe('checkbox input', () => {
    it('should handle valid checkbox input', async () => {
      const checkboxItems = ['item1', 'item2', 'item3']
      $.step.parameters.items = ['item1', 'item2', 'item3']

      mockedIsCheckboxItems.mockReturnValue(true)

      const result = await action.run!($)

      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: {
          iteration: FOR_EACH_ITERATION_KEY,
          iterations: 3,
          items: checkboxItems,
          inputSource: FOR_EACH_INPUT_SOURCE.STRING_ARRAY,
          item: `items.${FOR_EACH_ITERATION_KEY}`,
        },
      })

      expect(result).toStrictEqual({
        nextStep: {
          command: 'start-for-each',
          stepId: 'for-each',
        },
      })
    })

    it('should handle checkbox input with whitespace', async () => {
      const checkboxItems = ['   item1', 'item2', 'item3']
      $.step.parameters.items = ['   item1', 'item2', 'item3']

      mockedIsCheckboxItems.mockReturnValue(true)

      await action.run!($)

      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: {
          iteration: FOR_EACH_ITERATION_KEY,
          iterations: 3,
          items: checkboxItems,
          inputSource: FOR_EACH_INPUT_SOURCE.STRING_ARRAY,
          item: `items.${FOR_EACH_ITERATION_KEY}`,
        },
      })
    })

    it('should handle single checkbox item', async () => {
      const checkboxItems = ['single-item']
      $.step.parameters.items = ['single-item']

      mockedIsCheckboxItems.mockReturnValue(true)

      const result = await action.run!($)

      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: {
          iteration: FOR_EACH_ITERATION_KEY,
          iterations: 1,
          items: checkboxItems,
          inputSource: FOR_EACH_INPUT_SOURCE.STRING_ARRAY,
          item: `items.${FOR_EACH_ITERATION_KEY}`,
        },
      })

      expect(result).toStrictEqual({
        nextStep: {
          command: 'start-for-each',
          stepId: 'for-each',
        },
      })
    })

    it('should throw error when checkbox items validation fails', async () => {
      $.step.parameters.items = 'item1,item2,item3'

      await expect(action.run!($)).rejects.toThrow(StepError)
      await expect(action.run!($)).rejects.toThrow('Invalid input list')
      await expect(action.run!($)).rejects.toMatchObject({ kind: 'config' })
    })
  })

  describe('table input - backward compatibility with the old dataOut format', () => {
    const validTableData = {
      rows: [
        {
          data: {
            col1: 'value1',
            col2: 'value2',
          },
          rowId: 'row-1',
        },
        {
          data: {
            col1: 'value3',
            col2: 'value4',
          },
          rowId: 'row-2',
        },
      ],
      columns: [
        {
          id: 'col1',
          name: 'Column 1',
          value: 'col1-value',
        },
        {
          id: 'col2',
          name: 'Column 2',
          value: 'col2-value',
        },
      ],
      inputSource: FOR_EACH_INPUT_SOURCE.TILES,
    }

    const DATA_OUT = {
      dataOut: {
        items: validTableData,
      },
    }

    it('should handle valid table input (Tiles)', async () => {
      $.step.parameters.items = validTableData
      vi.mocked($.getLastExecutionStep).mockResolvedValueOnce(
        lastExecutionStep(DATA_OUT),
      )

      const processedResult = {
        rows: validTableData.rows,
        columns: PROCESSED_COLUMNS,
        inputSource: FOR_EACH_INPUT_SOURCE.TILES,
      }

      mockedProcessItems.mockReturnValue(processedResult)

      const result = await action.run!($)

      expect(mockedProcessItems).toHaveBeenCalledWith(validTableData)
      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: {
          iteration: FOR_EACH_ITERATION_KEY,
          iterations: 2,
          items: processedResult,
          inputSource: FOR_EACH_INPUT_SOURCE.TILES,
        },
      })
      expect(result).toStrictEqual({
        nextStep: {
          command: 'start-for-each',
          stepId: 'for-each',
        },
      })
    })

    it('should handle valid table input (M365 Excel)', async () => {
      const excelData = {
        ...validTableData,
        rows: validTableData.rows.map((row) => ({ data: row.data })), // No rowId for Excel
        inputSource: FOR_EACH_INPUT_SOURCE.M365_EXCEL,
      }

      $.step.parameters.items = excelData
      vi.mocked($.getLastExecutionStep).mockResolvedValueOnce(
        lastExecutionStep(DATA_OUT),
      )

      const processedResult = {
        rows: excelData.rows,
        columns: PROCESSED_COLUMNS,
        inputSource: FOR_EACH_INPUT_SOURCE.M365_EXCEL,
      }

      mockedProcessItems.mockReturnValue(processedResult)

      const result = await action.run!($)

      expect(mockedProcessItems).toHaveBeenCalledWith(excelData)
      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: {
          iteration: FOR_EACH_ITERATION_KEY,
          iterations: 2,
          items: processedResult,
          inputSource: FOR_EACH_INPUT_SOURCE.M365_EXCEL,
        },
      })

      expect(result).toStrictEqual({
        nextStep: {
          command: 'start-for-each',
          stepId: 'for-each',
        },
      })
    })

    it('should handle valid table input (FormSG Table field)', async () => {
      const mockTableFieldData = JSON.stringify(VALID_TABLE_DATA)
      $.step.parameters.items = mockTableFieldData
      vi.mocked($.getLastExecutionStep).mockResolvedValueOnce(
        lastExecutionStep(DATA_OUT),
      )

      const processedResult = {
        rows: VALID_TABLE_DATA.rows,
        columns: PROCESSED_COLUMNS,
        inputSource: FOR_EACH_INPUT_SOURCE.FORMSG_TABLE,
      }

      mockedProcessItems.mockReturnValue(processedResult)
      const result = await action.run!($)

      expect(mockedProcessItems).toHaveBeenCalledWith(VALID_TABLE_DATA)
      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: {
          iteration: FOR_EACH_ITERATION_KEY,
          iterations: 2,
          items: processedResult,
          inputSource: FOR_EACH_INPUT_SOURCE.FORMSG_TABLE,
        },
      })
      expect(result).toStrictEqual({
        nextStep: {
          command: 'start-for-each',
          stepId: 'for-each',
        },
      })
    })

    it('should handle FormSG Table field with no row data', async () => {
      const mockTableFieldData = {
        rows: [],
        columns: VALID_TABLE_DATA.columns,
      }

      const stringifiedTableFieldData = JSON.stringify(mockTableFieldData)

      $.step.parameters.items = stringifiedTableFieldData
      vi.mocked($.getLastExecutionStep).mockResolvedValueOnce(
        lastExecutionStep({
          dataOut: {
            items: mockTableFieldData,
          },
        }),
      )

      const processedResult = {
        rows: [],
        columns: PROCESSED_COLUMNS,
        inputSource: FOR_EACH_INPUT_SOURCE.FORMSG_TABLE,
      }

      mockedProcessItems.mockReturnValue(processedResult)
      const result = await action.run!($)

      expect(mockedProcessItems).toHaveBeenCalledWith({
        ...mockTableFieldData,
        inputSource: FOR_EACH_INPUT_SOURCE.FORMSG_TABLE,
      })
      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: {
          iteration: FOR_EACH_ITERATION_KEY,
          iterations: 0,
          items: processedResult,
          inputSource: FOR_EACH_INPUT_SOURCE.FORMSG_TABLE,
        },
      })

      expect(result).toStrictEqual({
        nextStep: {
          command: 'stop-execution',
          stepId: 'for-each',
        },
      })
    })

    it('should handle table input with empty rows', async () => {
      const emptyTableData = {
        rows: [],
        columns: validTableData.columns,
        inputSource: FOR_EACH_INPUT_SOURCE.TILES,
      }

      $.step.parameters.items = emptyTableData

      const processedResult = {
        rows: [],
        columns: PROCESSED_COLUMNS,
        inputSource: FOR_EACH_INPUT_SOURCE.TILES,
      }

      mockedProcessItems.mockReturnValue(processedResult)

      const result = await action.run!($)

      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: {
          iteration: FOR_EACH_ITERATION_KEY,
          iterations: 0,
          items: processedResult,
          inputSource: FOR_EACH_INPUT_SOURCE.TILES,
        },
      })

      expect(result).toStrictEqual({
        nextStep: {
          command: 'stop-execution',
          stepId: 'for-each',
        },
      })
    })
  })

  describe('table input - new dataOut format', () => {
    const newColumns = {} as Record<string, ProcessedColumn>
    VALID_TABLE_DATA.columns.forEach((column, index) => {
      newColumns[column.id] = {
        ...column,
        value: `data.columns.${column.id}`,
        order: index + 1,
      }
    })

    const DATA_OUT = {
      dataOut: {
        items: {
          ...VALID_TABLE_DATA,
          columns: newColumns,
        },
      },
    }

    it('should handle valid table input (Tiles)', async () => {
      $.step.parameters.items = VALID_TABLE_DATA
      vi.mocked($.getLastExecutionStep).mockResolvedValueOnce(
        lastExecutionStep(DATA_OUT),
      )

      const processedResult = {
        rows: VALID_TABLE_DATA.rows,
        columns: newColumns,
        inputSource: FOR_EACH_INPUT_SOURCE.TILES,
      }

      mockedProcessItems.mockReturnValue(processedResult)

      const result = await action.run!($)

      expect(mockedProcessItems).toHaveBeenCalledWith(VALID_TABLE_DATA)
      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: {
          iteration: FOR_EACH_ITERATION_KEY,
          iterations: 2,
          items: processedResult,
          inputSource: FOR_EACH_INPUT_SOURCE.TILES,
        },
      })
      expect(result).toStrictEqual({
        nextStep: {
          command: 'start-for-each',
          stepId: 'for-each',
        },
      })
    })

    it('should handle valid table input (M365 Excel)', async () => {
      const excelData = {
        ...VALID_TABLE_DATA,
        rows: VALID_TABLE_DATA.rows.map((row) => ({ data: row.data })), // No rowId for Excel
        inputSource: FOR_EACH_INPUT_SOURCE.M365_EXCEL,
      }

      $.step.parameters.items = excelData
      vi.mocked($.getLastExecutionStep).mockResolvedValueOnce(
        lastExecutionStep(DATA_OUT),
      )

      const processedResult = {
        rows: excelData.rows,
        columns: newColumns,
        inputSource: FOR_EACH_INPUT_SOURCE.M365_EXCEL,
      }

      mockedProcessItems.mockReturnValue(processedResult)

      const result = await action.run!($)

      expect(mockedProcessItems).toHaveBeenCalledWith(excelData)
      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: {
          iteration: FOR_EACH_ITERATION_KEY,
          iterations: 2,
          items: processedResult,
          inputSource: FOR_EACH_INPUT_SOURCE.M365_EXCEL,
        },
      })

      expect(result).toStrictEqual({
        nextStep: {
          command: 'start-for-each',
          stepId: 'for-each',
        },
      })
    })

    it('should handle table input with empty rows', async () => {
      const emptyTableData = {
        rows: [],
        columns: VALID_TABLE_DATA.columns,
        inputSource: FOR_EACH_INPUT_SOURCE.TILES,
      }

      $.step.parameters.items = emptyTableData

      const processedResult = {
        rows: [],
        columns: newColumns,
        inputSource: FOR_EACH_INPUT_SOURCE.TILES,
      }

      mockedProcessItems.mockReturnValue(processedResult)

      const result = await action.run!($)

      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: {
          iteration: FOR_EACH_ITERATION_KEY,
          iterations: 0,
          items: processedResult,
          inputSource: FOR_EACH_INPUT_SOURCE.TILES,
        },
      })

      expect(result).toStrictEqual({
        nextStep: {
          command: 'stop-execution',
          stepId: 'for-each',
        },
      })
    })

    it('should handle valid table input (FormSG Table field)', async () => {
      const mockTableFieldData = JSON.stringify(VALID_TABLE_DATA)
      $.step.parameters.items = mockTableFieldData
      vi.mocked($.getLastExecutionStep).mockResolvedValueOnce(
        lastExecutionStep(DATA_OUT),
      )

      const processedResult = {
        rows: VALID_TABLE_DATA.rows,
        columns: newColumns,
        inputSource: FOR_EACH_INPUT_SOURCE.FORMSG_TABLE,
      }

      mockedProcessItems.mockReturnValue(processedResult)
      const result = await action.run!($)

      expect(mockedProcessItems).toHaveBeenCalledWith(VALID_TABLE_DATA)
      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: {
          iteration: FOR_EACH_ITERATION_KEY,
          iterations: 2,
          items: processedResult,
          inputSource: FOR_EACH_INPUT_SOURCE.FORMSG_TABLE,
        },
      })
      expect(result).toStrictEqual({
        nextStep: {
          command: 'start-for-each',
          stepId: 'for-each',
        },
      })
    })

    it('should handle FormSG Table field with no row data', async () => {
      const mockTableFieldData = {
        rows: [],
        columns: VALID_TABLE_DATA.columns,
      }

      const stringifiedTableFieldData = JSON.stringify(mockTableFieldData)

      $.step.parameters.items = stringifiedTableFieldData
      vi.mocked($.getLastExecutionStep).mockResolvedValueOnce(
        lastExecutionStep(DATA_OUT),
      )

      const processedResult = {
        rows: [],
        columns: newColumns,
        inputSource: FOR_EACH_INPUT_SOURCE.FORMSG_TABLE,
      }

      mockedProcessItems.mockReturnValue(processedResult)
      const result = await action.run!($)

      expect(mockedProcessItems).toHaveBeenCalledWith({
        ...mockTableFieldData,
        inputSource: FOR_EACH_INPUT_SOURCE.FORMSG_TABLE,
      })
      expect(mocks.setActionItem).toHaveBeenCalledWith({
        raw: {
          iteration: FOR_EACH_ITERATION_KEY,
          iterations: 0,
          items: processedResult,
          inputSource: FOR_EACH_INPUT_SOURCE.FORMSG_TABLE,
        },
      })

      expect(result).toStrictEqual({
        nextStep: {
          command: 'stop-execution',
          stepId: 'for-each',
        },
      })
    })
  })

  describe('error handling', () => {
    it.each([
      { description: 'empty', items: '' },
      { description: 'whitespace-only', items: '   ' },
      { description: 'invalid JSON', items: '{ invalid json' },
      { description: 'missing', items: undefined },
      { description: 'null', items: null },
      {
        description: 'JSON missing required fields',
        items: JSON.stringify({ invalidField: 'value' }),
      },
      {
        description: 'table failing the table schema',
        items: { ...VALID_TABLE_DATA, columns: 'not-a-column-list' },
      },
    ])(
      'should throw a config StepError for $description input',
      async ({ items }) => {
        $.step.parameters.items = items

        await expect(action.run!($)).rejects.toThrow(StepError)
        await expect(action.run!($)).rejects.toThrow('Invalid input list')
        await expect(action.run!($)).rejects.toMatchObject({ kind: 'config' })
      },
    )

    const tooManyColumns = Array.from(
      { length: FOR_EACH_MAX_COLUMNS + 1 },
      (_, i) => ({ id: `col${i}`, name: `Column ${i}`, value: `col${i}` }),
    )

    it.each([
      {
        description: 'table',
        items: { ...VALID_TABLE_DATA, columns: tooManyColumns },
      },
      {
        description: 'FormSG Table field',
        items: JSON.stringify({ rows: [], columns: tooManyColumns }),
      },
    ])(
      'should throw a config StepError without saving output for a $description with too many columns',
      async ({ items }) => {
        $.step.parameters.items = items

        await expect(action.run!($)).rejects.toMatchObject({
          message: expect.stringContaining(
            `more than ${FOR_EACH_MAX_COLUMNS} columns`,
          ),
          kind: 'config',
        })
        expect(mockedProcessItems).not.toHaveBeenCalled()
        expect(mocks.setActionItem).not.toHaveBeenCalled()
      },
    )

    it('should throw a config StepError for a FormSG Table field failing the table schema', async () => {
      $.step.parameters.items = JSON.stringify({
        rows: [],
        columns: [{ id: 'col1', name: 'Column 1' }],
      })

      await expect(action.run!($)).rejects.toMatchObject({
        message: expect.stringContaining('Invalid input list'),
        kind: 'config',
      })
      expect(mocks.setActionItem).not.toHaveBeenCalled()
    })

    it('should throw a config StepError for an empty list in a test run', async () => {
      $.execution.testRun = true
      $.step.parameters.items = []

      await expect(action.run!($)).rejects.toMatchObject({ kind: 'config' })
    })

    it('should throw an internal StepError and log when processing valid input fails', async () => {
      $.step.parameters.items = VALID_TABLE_DATA
      mockedProcessItems.mockImplementationOnce(() => {
        throw new TypeError('columns is not iterable')
      })

      const loggerErrorSpy = vi.spyOn(logger, 'error').mockReturnValue(logger)

      await expect(action.run!($)).rejects.toMatchObject({
        kind: 'internal',
        message: expect.stringContaining('Invalid input list'),
      })
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          event: 'for-each-process-input-failed',
          errorName: 'TypeError',
          errorMessage: 'columns is not iterable',
          flowId: 'fake-pipe',
          stepId: 'for-each',
        }),
      )
    })
  })
})
