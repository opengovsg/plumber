import type { GenerateObjectResult } from 'ai'

/**
 * Builds a complete `generateObject` result that resolves to `object`, for tests that mock `generateObject`.
 */
export const generateObjectResult = <OBJECT>(
  object: OBJECT,
): GenerateObjectResult<OBJECT> => ({
  object,
  reasoning: undefined,
  finishReason: 'stop',
  usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
  warnings: undefined,
  request: {},
  response: {
    id: 'test-response',
    timestamp: new Date(0),
    modelId: 'test-model',
  },
  providerMetadata: undefined,
  toJsonResponse: (init) => Response.json(object, init),
})
