import type {
  ITableColumnAiBuilderTool,
  ITableColumnConfig,
  ITableConfig,
} from '@plumber/types'

export const createTileAiBuilderConfig = (traceId: string): ITableConfig => ({
  aiBuilderConfig: { traceId },
})

export const createColumnAiBuilderConfig = (
  traceId: string,
  tool: ITableColumnAiBuilderTool,
): ITableColumnConfig => ({
  aiBuilderConfig: { traceId, tool },
})
