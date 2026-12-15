import type { Knex } from 'knex'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { loadAgencyMapping } from '../agency/agency-mapping'
import { sgtDayWindow } from '../sgt-day'
import {
  type DimUserRow,
  dimUserTable,
  fetchDimUserPages,
} from '../tables/dim-user'
import { connectTestDb } from './helpers/test-db'

const SENDER = '00000000-0000-0000-0000-00000000000a'
const RECIPIENT = '00000000-0000-0000-0000-00000000000b'
const UNPROVEN = '00000000-0000-0000-0000-00000000000c'
const DELETED = '00000000-0000-0000-0000-00000000000d'
const FLOW = '00000000-0000-0000-0000-0000000000f1'
const BEFORE = new Date('2026-10-01T00:00:00.000Z')

const readPages = async (
  pages: AsyncIterable<DimUserRow[]>,
): Promise<DimUserRow[][]> => {
  const result: DimUserRow[][] = []

  for await (const page of pages) {
    result.push(page)
  }

  return result
}

describe('dim_user against the migrated schema', () => {
  let db: Knex

  beforeAll(async () => {
    db = connectTestDb()
    await db.raw('TRUNCATE users, flows, flow_transfers CASCADE')
    await db('users').insert([
      { id: SENDER, email: 'sender@tech.gov.sg', updated_at: BEFORE },
      {
        id: RECIPIENT,
        email: 'recipient@tech.gov.sg',
        last_login_at: new Date('2026-11-01T00:00:00.000Z'),
        updated_at: BEFORE,
      },
      // 10 Nov in Singapore runs from 9 Nov 16:00 to 10 Nov 16:00 UTC.
      {
        id: UNPROVEN,
        email: 'typo@example.invalid',
        updated_at: new Date('2026-11-10T09:00:00.000Z'),
      },
      {
        id: DELETED,
        email: 'gone@tech.gov.sg',
        deleted_at: new Date('2026-11-10T10:00:00.000Z'),
        updated_at: new Date('2026-11-10T10:00:00.000Z'),
      },
    ])
    // The sender has no login, so only the pipe they created and handed over proves the account.
    await db('flows').insert({
      id: FLOW,
      name: 'pipe',
      user_id: RECIPIENT,
      created_at: new Date('2026-11-10T08:00:00.000Z'),
    })
    await db('flow_transfers').insert({
      flow_id: FLOW,
      old_owner_id: SENDER,
      new_owner_id: RECIPIENT,
      status: 'approved',
    })
  })

  afterAll(async () => {
    await db.destroy()
  })

  it('reads every user with agency and verification', async () => {
    const rows = (
      await readPages(fetchDimUserPages(db, null, loadAgencyMapping()))
    ).flat()

    const byId = new Map(rows.map((row) => [row.user_id, row]))

    expect(Object.keys(rows[0]).sort()).toStrictEqual(
      Object.keys(dimUserTable.columns).sort(),
    )
    expect(byId.get(SENDER)).toMatchObject({
      agency: 'tech.gov.sg',
      is_verified: true,
    })
    expect(byId.get(RECIPIENT)).toMatchObject({ is_verified: true })
    expect(byId.get(UNPROVEN)).toMatchObject({
      is_verified: false,
      agency_category: 'unclassified',
    })
    expect(byId.get(DELETED)?.deleted_at).toStrictEqual(
      new Date('2026-11-10T10:00:00.000Z'),
    )
  })

  it('reads users whose row changed or who created a pipe on a Singapore day', async () => {
    const [rows] = await readPages(
      fetchDimUserPages(db, sgtDayWindow('2026-11-10'), loadAgencyMapping()),
    )

    // The sender's row is untouched, but their pipe proves the account that day. A deletion that day counts too.
    expect(rows.map((row) => row.user_id)).toStrictEqual([
      SENDER,
      UNPROVEN,
      DELETED,
    ])
    expect(rows[0]).toMatchObject({ is_verified: true, updated_at: BEFORE })
  })

  it('pages a full copy by user id without gaps', async () => {
    const pages = await readPages(
      fetchDimUserPages(db, null, loadAgencyMapping(), 3),
    )

    expect(pages.map((page) => page.map((row) => row.user_id))).toStrictEqual([
      [SENDER, RECIPIENT, UNPROVEN],
      [DELETED],
    ])
  })
})
