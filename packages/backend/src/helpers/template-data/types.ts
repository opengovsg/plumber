import type {
  IFlowTemplateConfig,
  IJSONObject,
  TemplateData,
} from '@plumber/types'
import type { Knex } from 'knex'
import type { z } from 'zod'

import type User from '@/models/user'

export interface TemplateDataResult {
  // Merged into the placeholder replacement map of createFlowFromTemplate.
  placeholders: IJSONObject
  templateConfig?: Partial<IFlowTemplateConfig>
}

// Undoes a write to a store outside the main database.
export interface TemplateDataCleanup {
  // Logged when the cleanup fails or is skipped, e.g. a tile table id.
  resourceId: string
  run(): Promise<void>
}

export interface TemplateDataHandler<T extends TemplateData = TemplateData> {
  schema: z.ZodType<T>
  /**
   * IMPORTANT: `trx` only covers the main database. Register a cleanup for
   * each write to another store, including one whose outcome is unknown.
   * Cleanups run only once `trx` has rolled back.
   */
  create(args: {
    user: User
    templateData: T
    position: number
    trx: Knex.Transaction
    addCleanup: (cleanup: TemplateDataCleanup) => void
  }): Promise<TemplateDataResult>
}
