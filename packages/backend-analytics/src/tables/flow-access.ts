import { BaseFlow, BaseFlowCollaborator } from '@plumber/backend-models'
import type { Knex } from 'knex'
import { z } from 'zod'

import type { SgtDayWindow } from '../sgt-day'
import type { SilverChangeTable } from '../silver-change-tables'
import { FIRST_UUID, pageAfter, pageById } from './page-by-id'

export const FLOW_ACCESS_PAGE_SIZE = 50_000

const flowAccessRowSchema = z.object({
  access_id: z.string(),
  user_id: z.string(),
  flow_id: z.string(),
  role: z.string(),
  created_at: z.date(),
  updated_at: z.date(),
  deleted_at: z.date().nullable(),
})

export type FlowAccessRow = z.infer<typeof flowAccessRowSchema>

type CollaboratorOnFlow = BaseFlowCollaborator & {
  flowDeletedAt: string | null
}

// IMPORTANT: keyed by pipe, not user, so a transfer's new owner row replaces the old owner's.
export function ownerAccessId(flowId: string): string {
  return `${flowId}:owner`
}

export function collaboratorAccessId(flowId: string, userId: string): string {
  return `${flowId}:${userId}`
}

// An owner row is the current owner dated from the pipe's creation. Join flow_transfer for handovers.
export function toOwnerAccessRow(flow: BaseFlow): unknown {
  return {
    access_id: ownerAccessId(flow.id),
    user_id: flow.userId,
    flow_id: flow.id,
    role: 'owner',
    created_at: flow.createdAt,
    updated_at: flow.updatedAt,
    deleted_at: flow.deletedAt,
  }
}

function earlierOf(a: string | null, b: string | null): string | null {
  if (a === null || b === null) {
    return a ?? b
  }

  return new Date(a).getTime() <= new Date(b).getTime() ? a : b
}

function laterOf(a: string, b: string): string {
  return new Date(a).getTime() >= new Date(b).getTime() ? a : b
}

// Removing a collaborator sets deleted_at and keeps the row, so past access stays countable.
// Deleting a pipe leaves its collaborator rows untouched, so their access ends with the pipe.
// A transfer to a collaborator soft-deletes their collaborator row, so it ends where their owner row starts.
// IMPORTANT: a removal racing the pipe deletion can stamp the collaborator row after the pipe.
export function toCollaboratorAccessRow(
  collaborator: CollaboratorOnFlow,
): unknown {
  return {
    access_id: collaboratorAccessId(collaborator.flowId, collaborator.userId),
    user_id: collaborator.userId,
    flow_id: collaborator.flowId,
    role: collaborator.role,
    created_at: collaborator.createdAt,
    // The pipe's deletion changes this row, so the later stamp orders it.
    updated_at: laterOf(
      collaborator.updatedAt,
      collaborator.flowDeletedAt ?? collaborator.updatedAt,
    ),
    deleted_at: earlierOf(collaborator.deletedAt, collaborator.flowDeletedAt),
  }
}

function fetchOwnerPage(
  db: Knex,
  window: SgtDayWindow | null,
  afterId: string,
  pageSize: number,
) {
  const query = BaseFlow.query(db)
    .withSoftDeleted()
    .whereNotNull('flows.user_id')
    .where('flows.id', '>', afterId)
    .select('id', 'user_id', 'created_at', 'updated_at', 'deleted_at')
    .orderBy('flows.id')
    .limit(pageSize)

  if (window) {
    query
      .where('flows.updated_at', '>=', window.start)
      .where('flows.updated_at', '<', window.end)
  }

  return query
}

function fetchCollaboratorPage(
  db: Knex,
  window: SgtDayWindow | null,
  after: { flowId: string; userId: string },
  pageSize: number,
) {
  const query = BaseFlowCollaborator.query(db)
    .withSoftDeleted()
    .join('flows', 'flows.id', 'flow_collaborators.flow_id')
    .select(
      'flow_collaborators.user_id',
      'flow_collaborators.flow_id',
      'flow_collaborators.role',
      'flow_collaborators.created_at',
      'flow_collaborators.updated_at',
      'flow_collaborators.deleted_at',
      'flows.deleted_at as flow_deleted_at',
    )
    .whereRaw(
      '(flow_collaborators.flow_id, flow_collaborators.user_id) > (?::uuid, ?::uuid)',
      [after.flowId, after.userId],
    )
    .orderBy(['flow_collaborators.flow_id', 'flow_collaborators.user_id'])
    .limit(pageSize)

  // IMPORTANT: a nested where callback starts a builder without withSoftDeleted, which hides removed collaborators.
  // Only a pipe's deletion changes its collaborator rows, so an ordinary edit re-sends none.
  if (window) {
    query.whereRaw(
      `((flow_collaborators.updated_at >= ? AND flow_collaborators.updated_at < ?)
        OR (flows.deleted_at >= ? AND flows.deleted_at < ?))`,
      [window.start, window.end, window.start, window.end],
    )
  }

  return query.castTo<CollaboratorOnFlow[]>()
}

/**
 * Owner rows, then collaborator rows, that changed on the day. A row's current state is its row with the latest day, then updated_at.
 *
 * Owners and collaborators are read apart, with no shared snapshot. A transfer committing between the reads stamps today, so tomorrow's file corrects it.
 */
export async function* fetchFlowAccessPages(
  db: Knex,
  window: SgtDayWindow | null,
  pageSize = FLOW_ACCESS_PAGE_SIZE,
): AsyncGenerator<FlowAccessRow[]> {
  for await (const page of pageById<BaseFlow>(
    (afterId, size) => fetchOwnerPage(db, window, afterId, size),
    pageSize,
  )) {
    yield z.array(flowAccessRowSchema).parse(page.map(toOwnerAccessRow))
  }

  for await (const page of pageAfter(
    (after, size) => fetchCollaboratorPage(db, window, after, size),
    (row: CollaboratorOnFlow) => ({ flowId: row.flowId, userId: row.userId }),
    { flowId: FIRST_UUID, userId: FIRST_UUID },
    pageSize,
  )) {
    yield z.array(flowAccessRowSchema).parse(page.map(toCollaboratorAccessRow))
  }
}

// flow_collaborators holds editors and viewers only. The owner comes from flows.user_id.
export const flowAccessTable: SilverChangeTable<FlowAccessRow> = {
  name: 'flow_access',
  version: 1,
  columns: {
    access_id: 'STRING',
    user_id: 'STRING',
    flow_id: 'STRING',
    role: 'STRING',
    created_at: 'TIMESTAMP',
    updated_at: 'TIMESTAMP',
    deleted_at: 'TIMESTAMP',
  },
  fetchPages: (db, window) => fetchFlowAccessPages(db, window),
}
