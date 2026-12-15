import type { IStepAiBuilderConfig, IStepConfig } from '@plumber/types'

export const createStepAiBuilderConfig = (
  traceId: string,
  tool: IStepAiBuilderConfig['tool'],
): IStepConfig => {
  if (!traceId) {
    return {}
  }

  return {
    aiBuilderConfig: [{ traceId, tool }],
  }
}

export const appendStepAiBuilderEvent = (
  config: IStepConfig | null | undefined,
  event: IStepAiBuilderConfig,
  options: { skipIfRecorded?: boolean } = {},
): IStepConfig => {
  const events = config?.aiBuilderConfig ?? []

  if (
    options.skipIfRecorded &&
    events.some(
      (existing) =>
        existing.traceId === event.traceId && existing.tool === event.tool,
    )
  ) {
    return {
      ...config,
      aiBuilderConfig: events,
    }
  }

  return {
    ...config,
    aiBuilderConfig: [...events, event],
  }
}

export const stampStepDeletedByAi = (
  config: IStepConfig | null | undefined,
  traceId: string,
): IStepConfig =>
  appendStepAiBuilderEvent(config, {
    traceId,
    tool: 'delete_step',
  })
