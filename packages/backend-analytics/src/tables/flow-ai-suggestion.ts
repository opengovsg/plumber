import { BaseFlow } from '@plumber/backend-models'
import type { Knex } from 'knex'
import { z } from 'zod'

import type { SgtDayWindow } from '../sgt-day'
import type { SilverChangeTable } from '../silver-change-tables'
import { pageById } from './page-by-id'

export const FLOW_AI_SUGGESTION_PAGE_SIZE = 10_000

const flowAiSuggestionRowSchema = z.object({
  flow_id: z.string(),
  position: z.number().int(),
  step_id: z.string().nullable(),
  app_key: z.string().nullable(),
  action_key: z.string().nullable(),
  ai_trace_id: z.string().nullable(),
  updated_at: z.date(),
})

export type FlowAiSuggestionRow = z.infer<typeof flowAiSuggestionRowSchema>

// Diffing these against flow_step shows how much users change what the AI Builder proposed.
// IMPORTANT: the browser builder saves suggestions only from #2576. An AI pipe with no rows here is unknown, not zero.
// IMPORTANT: join flow_step on step_id, never position. An MRF pipe's stage steps shift every saved position. A null step_id predates step id capture, or marks an MRF action whose build rolled back.
const HAS_SUGGESTIONS_SQL =
  "jsonb_typeof(flows.config -> 'aiBuilderConfig' -> 'suggested') = 'array'"

const FLOW_AI_SUGGESTION_SQL = `
  SELECT
    f.id AS flow_id,
    (s ->> 'position')::int AS position,
    s ->> 'stepId' AS step_id,
    s ->> 'appKey' AS app_key,
    s ->> 'key' AS action_key,
    f.config -> 'aiBuilderConfig' ->> 'traceId' AS ai_trace_id,
    f.updated_at
  FROM flows f
  CROSS JOIN LATERAL jsonb_array_elements(f.config -> 'aiBuilderConfig' -> 'suggested') AS s
  WHERE f.id = ANY(?::uuid[])
  ORDER BY f.id, position
`

// The array check guards jsonb_array_elements, which fails on a non-array value.
const fetchSuggestedFlowPage = (
  db: Knex,
  window: SgtDayWindow | null,
  afterId: string,
  pageSize: number,
) => {
  const query = BaseFlow.query(db)
    .withSoftDeleted()
    .select('flows.id')
    .whereRaw(HAS_SUGGESTIONS_SQL)
    .where('flows.id', '>', afterId)
    .orderBy('flows.id')
    .limit(pageSize)

  if (window) {
    query
      .where('flows.updated_at', '>=', window.start)
      .where('flows.updated_at', '<', window.end)
  }

  return query
}

export const fetchFlowAiSuggestionPages =
  async function* fetchFlowAiSuggestionPages(
    db: Knex,
    window: SgtDayWindow | null,
    pageSize = FLOW_AI_SUGGESTION_PAGE_SIZE,
  ): AsyncGenerator<FlowAiSuggestionRow[]> {
    for await (const flows of pageById<BaseFlow>(
      (afterId, size) => fetchSuggestedFlowPage(db, window, afterId, size),
      pageSize,
    )) {
      const result = await db.raw(FLOW_AI_SUGGESTION_SQL, [
        flows.map((flow) => flow.id),
      ])

      yield z.array(flowAiSuggestionRowSchema).parse(result.rows)
    }
  }

/**
 * Every suggestion of each pipe whose updated_at falls on the day. A pipe's current list is its rows with the latest day.
 *
 * IMPORTANT: a list is saved once, when the pipe is created, so it never shrinks and needs no empty marker.
 */
export const flowAiSuggestionTable: SilverChangeTable<FlowAiSuggestionRow> = {
  name: 'flow_ai_suggestion',
  version: 1,
  columns: {
    flow_id: 'STRING',
    position: 'INT64',
    step_id: 'STRING',
    app_key: 'STRING',
    action_key: 'STRING',
    ai_trace_id: 'STRING',
    updated_at: 'TIMESTAMP',
  },
  fetchPages: (db, window) => fetchFlowAiSuggestionPages(db, window),
}
