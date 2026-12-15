import type { Mock } from 'vitest'
import { vi } from 'vitest'

import type Step from '@/models/step'

export interface FakeStepListQuery {
  where: Mock<(column: string, value: string) => FakeStepListQuery>
  orderBy: Mock<(column: string, direction: string) => FakeStepListQuery>
  throwIfNotFound: Mock<() => Promise<Step[]>>
}

// Stands in for `Step.query().where(...).orderBy(...).throwIfNotFound()` in unit tests without a database.
export const fakeStepListQuery = (steps: Step[]): FakeStepListQuery => {
  const query: FakeStepListQuery = {
    where: vi.fn<(column: string, value: string) => FakeStepListQuery>(),
    orderBy: vi.fn<(column: string, direction: string) => FakeStepListQuery>(),
    throwIfNotFound: vi.fn<() => Promise<Step[]>>().mockResolvedValue(steps),
  }

  query.where.mockReturnValue(query)
  query.orderBy.mockReturnValue(query)

  return query
}
