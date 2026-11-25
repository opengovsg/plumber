import { BaseFlow } from '@plumber/backend-models'
import type { Knex } from 'knex'
import { z } from 'zod'

import type { SgtDayWindow } from '../sgt-day'
import type { SilverChangeTable } from '../silver-change-tables'
import { FIRST_APPROVED_TRANSFER, flowCreatorSql } from './flow-creator'
import { pageById } from './page-by-id'

export const FLOW_STAGE_PAGE_SIZE = 50_000

// Duplicates made before PLU-1033 shipped in v1.101.0 on 3 Nov 2026 carry no marker.
// A pipe from before this time with no marker could be manual or a copy, so its path stays null.
export const DUPLICATE_TRACKED_FROM = new Date('2026-11-03T16:00:00.000Z')

const flowStageRowSchema = z.object({
  flow_id: z.string(),
  owner_user_id: z.string().nullable(),
  creator_user_id: z.string().nullable(),
  creation_path: z.enum(['duplicate', 'template', 'ai', 'manual']).nullable(),
  template_id: z.string().nullable(),
  duplicated_from_flow_id: z.string().nullable(),
  created_at: z.date(),
  updated_at: z.date(),
  published_at: z.date().nullable(),
  is_active: z.boolean(),
  deleted_at: z.date().nullable(),
  created_by_ai: z.boolean(),
  ai_trace_id: z.string().nullable(),
})

export type FlowStageRow = z.infer<typeof flowStageRowSchema>

// A duplicate drops templateConfig and aiBuilderConfig, so the duplicate check needs no precedence over them.
const CREATION_PATH_SQL = `
  CASE
    WHEN flows.config ->> 'duplicatedFromFlowId' IS NOT NULL THEN 'duplicate'
    WHEN flows.config -> 'templateConfig' ->> 'templateId' IS NOT NULL THEN 'template'
    WHEN jsonb_typeof(flows.config -> 'aiBuilderConfig') = 'object' THEN 'ai'
    WHEN flows.created_at >= ? THEN 'manual'
  END AS creation_path
`

type FlowWithStage = BaseFlow & {
  creatorUserId: string | null
  creationPath: string | null
  templateId: string | null
  duplicatedFromFlowId: string | null
  createdByAi: boolean
  aiTraceId: string | null
}

// First test and first real run come from execution_daily, in the views.
// published_at is the current publish only. First publish comes from the publish events.
export function toFlowStageRow(flow: FlowWithStage): unknown {
  return {
    flow_id: flow.id,
    owner_user_id: flow.userId,
    creator_user_id: flow.creatorUserId,
    creation_path: flow.creationPath,
    template_id: flow.templateId,
    duplicated_from_flow_id: flow.duplicatedFromFlowId,
    created_at: flow.createdAt,
    updated_at: flow.updatedAt,
    published_at: flow.publishedAt ?? null,
    is_active: flow.active ?? false,
    deleted_at: flow.deletedAt,
    created_by_ai: flow.createdByAi,
    ai_trace_id: flow.aiTraceId,
  }
}

function fetchFlowPage(
  db: Knex,
  window: SgtDayWindow | null,
  afterId: string,
  pageSize: number,
) {
  const query = BaseFlow.query(db)
    .withSoftDeleted()
    .select(
      'flows.id',
      'flows.user_id',
      'flows.created_at',
      'flows.updated_at',
      'flows.published_at',
      'flows.active',
      'flows.deleted_at',
      db.raw(`${flowCreatorSql('flows')} AS creator_user_id`),
      db.raw(CREATION_PATH_SQL, [DUPLICATE_TRACKED_FROM]),
      db.raw(
        "flows.config -> 'templateConfig' ->> 'templateId' AS template_id",
      ),
      db.raw(
        "flows.config ->> 'duplicatedFromFlowId' AS duplicated_from_flow_id",
      ),
      db.raw(
        "coalesce(jsonb_typeof(flows.config -> 'aiBuilderConfig') = 'object', false) AS created_by_ai",
      ),
      db.raw("flows.config -> 'aiBuilderConfig' ->> 'traceId' AS ai_trace_id"),
    )
    .leftJoin(
      db.raw(FIRST_APPROVED_TRANSFER),
      'first_transfer.flow_id',
      'flows.id',
    )
    .where('flows.id', '>', afterId)
    .orderBy('flows.id')
    .limit(pageSize)

  // Approving a transfer patches the pipe's owner, so updated_at also covers a creator change.
  if (window) {
    query
      .where('flows.updated_at', '>=', window.start)
      .where('flows.updated_at', '<', window.end)
  }

  return query.castTo<FlowWithStage[]>()
}

export async function* fetchFlowStagePages(
  db: Knex,
  window: SgtDayWindow | null,
  pageSize = FLOW_STAGE_PAGE_SIZE,
): AsyncGenerator<FlowStageRow[]> {
  for await (const page of pageById<FlowWithStage>(
    (afterId, size) => fetchFlowPage(db, window, afterId, size),
    pageSize,
  )) {
    yield z.array(flowStageRowSchema).parse(page.map(toFlowStageRow))
  }
}

/**
 * Pipes whose updated_at falls on the day, soft deletes included. A pipe's current state is its row with the latest day, then updated_at.
 *
 * IMPORTANT: a migration or script that writes pipes directly skips updated_at. Re-baseline with --full after one.
 */
export const flowStageTable: SilverChangeTable<FlowStageRow> = {
  name: 'flow_stage',
  version: 1,
  columns: {
    flow_id: 'STRING',
    owner_user_id: 'STRING',
    creator_user_id: 'STRING',
    creation_path: 'STRING',
    template_id: 'STRING',
    duplicated_from_flow_id: 'STRING',
    created_at: 'TIMESTAMP',
    updated_at: 'TIMESTAMP',
    published_at: 'TIMESTAMP',
    is_active: 'BOOLEAN',
    deleted_at: 'TIMESTAMP',
    created_by_ai: 'BOOLEAN',
    ai_trace_id: 'STRING',
  },
  fetchPages: (db, window) => fetchFlowStagePages(db, window),
}
