import type { Knex } from 'knex'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { sgtDayWindow } from '../sgt-day'
import {
  collaboratorAccessId,
  fetchFlowAccessPages,
  ownerAccessId,
} from '../tables/flow-access'
import { fetchFlowAiSuggestionPages } from '../tables/flow-ai-suggestion'
import { fetchFlowStagePages } from '../tables/flow-stage'
import { connectTestDb } from './helpers/test-db'

const CREATOR = '00000000-0000-0000-0000-00000000000a'
const NEW_OWNER = '00000000-0000-0000-0000-00000000000b'
const EDITOR = '00000000-0000-0000-0000-00000000000c'
const VIEWER = '00000000-0000-0000-0000-00000000000d'
const AI_FLOW = '00000000-0000-0000-0000-0000000000f1'
const COPY_FLOW = '00000000-0000-0000-0000-0000000000f2'
const MANUAL_FLOW = '00000000-0000-0000-0000-0000000000f3'
const OLD_FLOW = '00000000-0000-0000-0000-0000000000f4'
const SUGGESTED_STEP = '00000000-0000-0000-0000-0000000000e2'
const COPY_DELETED_AT = new Date('2026-11-12T00:00:00.000Z')
const MANUAL_UPDATED_AT = new Date('2026-11-10T08:00:00.000Z')
const AI_UPDATED_AT = new Date('2026-11-11T08:00:00.000Z')

const readPages = async <Row>(
  pages: AsyncIterable<Row[]>,
): Promise<Row[][]> => {
  const result: Row[][] = []

  for await (const page of pages) {
    result.push(page)
  }

  return result
}

describe('pipe tables against the migrated schema', () => {
  let db: Knex

  beforeAll(async () => {
    db = connectTestDb()
    await db.raw(
      'TRUNCATE users, flows, flow_transfers, flow_collaborators CASCADE',
    )
    await db('users').insert([
      { id: CREATOR, email: 'creator@tech.gov.sg' },
      { id: NEW_OWNER, email: 'new-owner@tech.gov.sg' },
      { id: EDITOR, email: 'editor@tech.gov.sg' },
      { id: VIEWER, email: 'viewer@tech.gov.sg' },
    ])
    const after = new Date('2026-11-10T00:00:00.000Z')
    await db('flows').insert([
      {
        id: AI_FLOW,
        name: 'ai',
        user_id: CREATOR,
        created_at: after,
        updated_at: AI_UPDATED_AT,
        config: {
          aiBuilderConfig: {
            traceId: 'trace-1',
            suggested: [
              { position: 1, appKey: 'formsg', key: 'newSubmission' },
              {
                position: 2,
                appKey: 'tiles',
                key: 'createTileRow',
                stepId: SUGGESTED_STEP,
              },
            ],
          },
        },
      },
      {
        id: COPY_FLOW,
        name: 'copy',
        user_id: NEW_OWNER,
        created_at: after,
        deleted_at: COPY_DELETED_AT,
        config: { duplicatedFromFlowId: AI_FLOW },
      },
      {
        id: MANUAL_FLOW,
        name: 'manual',
        user_id: CREATOR,
        created_at: after,
        updated_at: MANUAL_UPDATED_AT,
        config: {},
      },
      // Created before duplicates were marked, so its path is unknown.
      {
        id: OLD_FLOW,
        name: 'old',
        user_id: CREATOR,
        created_at: new Date('2026-10-01T00:00:00.000Z'),
        config: {},
      },
    ])
    await db('flow_transfers').insert({
      flow_id: COPY_FLOW,
      old_owner_id: CREATOR,
      new_owner_id: NEW_OWNER,
      status: 'approved',
    })
    await db('flow_collaborators').insert([
      {
        flow_id: COPY_FLOW,
        user_id: EDITOR,
        role: 'editor',
        updated_by: NEW_OWNER,
        updated_at: MANUAL_UPDATED_AT,
      },
      // Approving a transfer to a collaborator soft-deletes their collaborator row.
      {
        flow_id: COPY_FLOW,
        user_id: NEW_OWNER,
        role: 'editor',
        updated_by: NEW_OWNER,
        deleted_at: new Date('2026-11-11T00:00:00.000Z'),
      },
      // A removal that passed its check before the pipe was deleted, then committed after.
      {
        flow_id: COPY_FLOW,
        user_id: VIEWER,
        role: 'viewer',
        updated_by: NEW_OWNER,
        deleted_at: new Date('2026-11-13T00:00:00.000Z'),
      },
      // Unchanged since October, on a pipe edited on 10 Nov.
      {
        flow_id: MANUAL_FLOW,
        user_id: VIEWER,
        role: 'viewer',
        updated_by: CREATOR,
        updated_at: new Date('2026-10-01T00:00:00.000Z'),
      },
    ])
  })

  afterAll(async () => {
    await db.destroy()
  })

  it('flow_stage reads the path, owner and creator of each pipe', async () => {
    const rows = (await readPages(fetchFlowStagePages(db, null))).flat()
    const byId = new Map(rows.map((row) => [row.flow_id, row]))

    expect(byId.get(AI_FLOW)).toMatchObject({
      creation_path: 'ai',
      created_by_ai: true,
      ai_trace_id: 'trace-1',
    })
    expect(byId.get(COPY_FLOW)).toMatchObject({
      creation_path: 'duplicate',
      duplicated_from_flow_id: AI_FLOW,
      owner_user_id: NEW_OWNER,
      creator_user_id: CREATOR,
    })
    expect(byId.get(MANUAL_FLOW)).toMatchObject({
      creation_path: 'manual',
      duplicated_from_flow_id: null,
    })
    expect(byId.get(OLD_FLOW)?.creation_path).toBeNull()
  })

  it('flow_stage reads the pipes that changed on a Singapore day', async () => {
    const [rows] = await readPages(
      fetchFlowStagePages(db, sgtDayWindow('2026-11-10')),
    )

    expect(rows).toStrictEqual([
      expect.objectContaining({
        flow_id: MANUAL_FLOW,
        updated_at: MANUAL_UPDATED_AT,
      }),
    ])
  })

  it('flow_stage pages a full copy by pipe id without gaps', async () => {
    const pages = await readPages(fetchFlowStagePages(db, null, 3))

    expect(pages.map((page) => page.map((row) => row.flow_id))).toStrictEqual([
      [AI_FLOW, COPY_FLOW, MANUAL_FLOW],
      [OLD_FLOW],
    ])
  })

  it('flow_access ends the collaborator row of a collaborator who became owner', async () => {
    const rows = (await readPages(fetchFlowAccessPages(db, null))).flat()

    expect(
      rows.filter(
        (row) => row.flow_id === COPY_FLOW && row.user_id === NEW_OWNER,
      ),
    ).toStrictEqual([
      expect.objectContaining({
        access_id: ownerAccessId(COPY_FLOW),
        role: 'owner',
      }),
      expect.objectContaining({
        access_id: collaboratorAccessId(COPY_FLOW, NEW_OWNER),
        role: 'editor',
        deleted_at: new Date('2026-11-11T00:00:00.000Z'),
      }),
    ])
  })

  it('flow_access ends collaborator access when the pipe is deleted', async () => {
    const rows = (await readPages(fetchFlowAccessPages(db, null))).flat()
    const copyRows = rows.filter((row) => row.flow_id === COPY_FLOW)

    expect(copyRows).toStrictEqual(
      expect.arrayContaining([
        expect.objectContaining({
          user_id: EDITOR,
          role: 'editor',
          deleted_at: COPY_DELETED_AT,
        }),
        expect.objectContaining({
          user_id: VIEWER,
          role: 'viewer',
          deleted_at: COPY_DELETED_AT,
        }),
      ]),
    )
  })

  it('flow_access reads owners, then collaborators, that changed on a Singapore day', async () => {
    const rows = (
      await readPages(fetchFlowAccessPages(db, sgtDayWindow('2026-11-10')))
    ).flat()

    // The edit to MANUAL_FLOW re-sends its owner row, not its unchanged viewer.
    expect(rows.map((row) => row.access_id)).toStrictEqual([
      ownerAccessId(MANUAL_FLOW),
      collaboratorAccessId(COPY_FLOW, EDITOR),
    ])
  })

  it('flow_access re-sends every collaborator of a pipe deleted that day', async () => {
    const rows = (
      await readPages(fetchFlowAccessPages(db, sgtDayWindow('2026-11-12')))
    ).flat()

    expect(rows.map((row) => row.access_id)).toStrictEqual([
      collaboratorAccessId(COPY_FLOW, NEW_OWNER),
      collaboratorAccessId(COPY_FLOW, EDITOR),
      collaboratorAccessId(COPY_FLOW, VIEWER),
    ])
    expect(rows.every((row) => row.deleted_at !== null)).toBe(true)
  })

  it('flow_access pages owners and collaborators without gaps', async () => {
    const pages = await readPages(fetchFlowAccessPages(db, null, 2))

    expect(pages.map((page) => page.map((row) => row.access_id))).toStrictEqual(
      [
        [ownerAccessId(AI_FLOW), ownerAccessId(COPY_FLOW)],
        [ownerAccessId(MANUAL_FLOW), ownerAccessId(OLD_FLOW)],
        [
          collaboratorAccessId(COPY_FLOW, NEW_OWNER),
          collaboratorAccessId(COPY_FLOW, EDITOR),
        ],
        [
          collaboratorAccessId(COPY_FLOW, VIEWER),
          collaboratorAccessId(MANUAL_FLOW, VIEWER),
        ],
      ],
    )
  })

  it('flow_ai_suggestion reads one row per suggested step', async () => {
    const rows = (await readPages(fetchFlowAiSuggestionPages(db, null))).flat()

    expect(rows).toStrictEqual([
      expect.objectContaining({
        flow_id: AI_FLOW,
        position: 1,
        step_id: null,
        app_key: 'formsg',
        action_key: 'newSubmission',
        updated_at: AI_UPDATED_AT,
      }),
      expect.objectContaining({
        flow_id: AI_FLOW,
        position: 2,
        step_id: SUGGESTED_STEP,
      }),
    ])
  })

  it('flow_ai_suggestion re-reads the whole list of a pipe changed on a Singapore day', async () => {
    const changed = await readPages(
      fetchFlowAiSuggestionPages(db, sgtDayWindow('2026-11-11')),
    )

    const unchanged = await readPages(
      fetchFlowAiSuggestionPages(db, sgtDayWindow('2026-11-10')),
    )

    expect(changed.flat().map((row) => row.position)).toStrictEqual([1, 2])
    expect(unchanged).toStrictEqual([])
  })
})
