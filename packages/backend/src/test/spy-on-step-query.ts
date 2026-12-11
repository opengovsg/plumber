import { vi } from 'vitest'

import Step from '@/models/step'

type QueryChain = Record<string, ReturnType<typeof vi.fn>>

export const spyOnStepQuery = (
  implementation: (...args: unknown[]) => QueryChain,
): ReturnType<typeof vi.spyOn> =>
  vi.spyOn(Step, 'query').mockImplementation(implementation as never)

export const createStepQueryChain =
  (chain: QueryChain): ((...args: unknown[]) => QueryChain) =>
  () =>
    chain
