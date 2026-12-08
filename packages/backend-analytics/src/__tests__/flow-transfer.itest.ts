import type { Knex } from 'knex'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { sgtDayWindow } from '../sgt-day'
import {
  fetchFlowTransferPages,
  type FlowTransferRow,
} from '../tables/flow-transfer'
import { connectTestDb } from './helpers/test-db'

const SENDER = '00000000-0000-0000-0000-00000000000a'
const RECIPIENT = '00000000-0000-0000-0000-00000000000b'
const FLOW = '00000000-0000-0000-0000-0000000000f1'
const APPROVED = '00000000-0000-0000-0000-0000000000a1'
const REJECTED = '00000000-0000-0000-0000-0000000000a2'
const NEXT_DAY = '00000000-0000-0000-0000-0000000000a3'

const collect = async (
  pages: AsyncIterable<FlowTransferRow[]>,
): Promise<FlowTransferRow[][]> => {
  const result: FlowTransferRow[][] = []

  for await (const page of pages) {
    result.push(page)
  }

  return result
}

describe('flow_transfer against the migrated schema', () => {
  let db: Knex

  beforeAll(async () => {
    db = connectTestDb()
    await db.raw('TRUNCATE users, flows, flow_transfers CASCADE')
    await db('users').insert([
      { id: SENDER, email: 'sender@tech.gov.sg' },
      { id: RECIPIENT, email: 'recipient@tech.gov.sg' },
    ])
    await db('flows').insert({ id: FLOW, name: 'pipe', user_id: RECIPIENT })

    const transfer = (id: string, status: string, updatedAt: string) => ({
      id,
      flow_id: FLOW,
      old_owner_id: SENDER,
      new_owner_id: RECIPIENT,
      status,
      updated_at: new Date(updatedAt),
    })

    // 10 Nov in Singapore runs from 9 Nov 16:00 to 10 Nov 16:00 UTC.
    await db('flow_transfers').insert([
      transfer(APPROVED, 'approved', '2026-11-10T15:59:59.000Z'),
      transfer(REJECTED, 'rejected', '2026-11-09T16:00:00.000Z'),
      transfer(NEXT_DAY, 'rejected', '2026-11-10T16:00:00.000Z'),
    ])
  })

  afterAll(async () => {
    await db.destroy()
  })

  it('reads the transfers that changed on a Singapore day', async () => {
    const [rows] = await collect(
      fetchFlowTransferPages(db, sgtDayWindow('2026-11-10')),
    )

    expect(rows).toStrictEqual([
      expect.objectContaining({
        transfer_id: APPROVED,
        flow_id: FLOW,
        old_owner_user_id: SENDER,
        new_owner_user_id: RECIPIENT,
        status: 'approved',
      }),
      expect.objectContaining({ transfer_id: REJECTED, status: 'rejected' }),
    ])
  })

  it('pages a full copy by transfer id without gaps', async () => {
    const pages = await collect(fetchFlowTransferPages(db, null, 2))

    expect(
      pages.map((page) => page.map((row) => row.transfer_id)),
    ).toStrictEqual([[APPROVED, REJECTED], [NEXT_DAY]])
  })
})
