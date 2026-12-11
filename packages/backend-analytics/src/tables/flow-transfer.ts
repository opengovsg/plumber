import { BaseFlowTransfer } from '@plumber/backend-models'
import type { Knex } from 'knex'
import { z } from 'zod'

import type { SgtDayWindow } from '../sgt-day'
import type { SilverChangeTable } from '../silver-change-tables'
import { pageById } from './page-by-id'

export const FLOW_TRANSFER_PAGE_SIZE = 50_000

const flowTransferRowSchema = z.object({
  transfer_id: z.string(),
  flow_id: z.string(),
  old_owner_user_id: z.string(),
  new_owner_user_id: z.string(),
  status: z.string(),
  created_at: z.date(),
  updated_at: z.date(),
})

export type FlowTransferRow = z.infer<typeof flowTransferRowSchema>

const fetchTransferPage = (
  db: Knex,
  window: SgtDayWindow | null,
  afterId: string,
  pageSize: number,
) => {
  // flow_transfers forbids soft deletes, so this only skips the soft-delete filter's column check.
  const query = BaseFlowTransfer.query(db)
    .withSoftDeleted()
    .where('flow_transfers.id', '>', afterId)
    .orderBy('flow_transfers.id')
    .limit(pageSize)

  if (window) {
    query
      .where('flow_transfers.updated_at', '>=', window.start)
      .where('flow_transfers.updated_at', '<', window.end)
  }

  return query
}

export const fetchFlowTransferPages = async function* fetchFlowTransferPages(
  db: Knex,
  window: SgtDayWindow | null,
  pageSize = FLOW_TRANSFER_PAGE_SIZE,
): AsyncGenerator<FlowTransferRow[]> {
  for await (const page of pageById<BaseFlowTransfer>(
    (afterId, size) => fetchTransferPage(db, window, afterId, size),
    pageSize,
  )) {
    yield z.array(flowTransferRowSchema).parse(page.map(toFlowTransferRow))
  }
}

/**
 * Transfers whose updated_at falls on the day. A transfer's current state is its row with the latest day, then updated_at.
 *
 * A handover makes the old owner look lapsed and the new owner newly activated.
 * The north star joins this table by flow_id to re-attribute them.
 */
export const flowTransferTable: SilverChangeTable<FlowTransferRow> = {
  name: 'flow_transfer',
  version: 1,
  columns: {
    transfer_id: 'STRING',
    flow_id: 'STRING',
    old_owner_user_id: 'STRING',
    new_owner_user_id: 'STRING',
    status: 'STRING',
    created_at: 'TIMESTAMP',
    updated_at: 'TIMESTAMP',
  },
  fetchPages: (db, window) => fetchFlowTransferPages(db, window),
}

export const toFlowTransferRow = (transfer: BaseFlowTransfer): unknown => ({
  transfer_id: transfer.id,
  flow_id: transfer.flowId,
  old_owner_user_id: transfer.oldOwnerId,
  new_owner_user_id: transfer.newOwnerId,
  status: transfer.status,
  created_at: transfer.createdAt,
  updated_at: transfer.updatedAt,
})
