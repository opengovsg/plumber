import type { Knex } from 'knex'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { sgtDayWindow } from '../sgt-day'
import { fetchFlowStepPages } from '../tables/flow-step'
import type { FlowStepRow } from '../tables/flow-step'
import { connectTestDb } from './helpers/test-db'

const OWNER = '00000000-0000-0000-0000-00000000000a'
const FLOW_A = '00000000-0000-0000-0000-0000000000f1'
const FLOW_B = '00000000-0000-0000-0000-0000000000f2'
const STEP_LAST_SECOND = '00000000-0000-0000-0000-000000000001'
const STEP_DELETED = '00000000-0000-0000-0000-000000000002'
const STEP_NEXT_DAY = '00000000-0000-0000-0000-000000000003'
const STEP_OTHER_FLOW = '00000000-0000-0000-0000-000000000004'

const collect = async (
  pages: AsyncIterable<FlowStepRow[]>,
): Promise<FlowStepRow[][]> => {
  const result: FlowStepRow[][] = []

  for await (const page of pages) {
    result.push(page)
  }

  return result
}

describe('flow_step against the migrated schema', () => {
  let db: Knex

  beforeAll(async () => {
    db = connectTestDb()
    await db.raw('TRUNCATE users, flows, steps CASCADE')
    await db('users').insert({ id: OWNER, email: 'owner@tech.gov.sg' })
    await db('flows').insert([
      // Made from a template, so its steps can show a setup guide.
      {
        id: FLOW_A,
        name: 'a',
        user_id: OWNER,
        config: { templateConfig: { templateId: 'reminder' } },
      },
      { id: FLOW_B, name: 'b', user_id: OWNER },
    ])

    const step = (id: string, flowId: string, updatedAt: string) => ({
      id,
      flow_id: flowId,
      type: 'action',
      position: 2,
      app_key: 'tiles',
      key: 'createTileRow',
      status: 'completed',
      parameters: { tableId: `table-${id.slice(-1)}` },
      updated_at: new Date(updatedAt),
    })

    // 10 Nov in Singapore runs from 9 Nov 16:00 to 10 Nov 16:00 UTC.
    await db('steps').insert([
      {
        ...step(STEP_LAST_SECOND, FLOW_A, '2026-11-10T15:59:59.000Z'),
        version: 2,
        config: {
          stepName: 'Save the row',
          endStepId: STEP_OTHER_FLOW,
          approval: { branch: 'reject', stepId: STEP_DELETED },
          templateConfig: { appEventKey: 'tiles_createTileRow' },
          aiBuilderConfig: [
            { traceId: 't2', tool: 'update_step_parameters' },
            { traceId: 't1', tool: 'create_step' },
            { traceId: 't3', tool: 'update_step_parameters' },
          ],
        },
      },
      // The reminder template stores a config for a scheduler step, which the editor shows no guide for.
      {
        ...step(STEP_DELETED, FLOW_A, '2026-11-09T16:00:00.000Z'),
        app_key: 'scheduler',
        key: 'everyDay',
        config: { templateConfig: { appEventKey: 'scheduler_everyDay' } },
        deleted_at: new Date('2026-11-09T16:00:00.000Z'),
      },
      {
        ...step(STEP_NEXT_DAY, FLOW_A, '2026-11-10T16:00:00.000Z'),
        config: { templateConfig: { customTemplate: 'Pick your table' } },
      },
      {
        ...step(STEP_OTHER_FLOW, FLOW_B, '2026-11-10T08:00:00.000Z'),
        parameters: { tableId: { id: 'table-x', note: 'not a resource' } },
        config: { templateConfig: {}, stepName: '' },
      },
    ])
  })

  afterAll(async () => {
    await db.destroy()
  })

  it('reads the steps that changed on a Singapore day, deletes included', async () => {
    const [rows] = await collect(
      fetchFlowStepPages(db, sgtDayWindow('2026-11-10')),
    )

    expect(rows.map((row) => row.step_id)).toStrictEqual([
      STEP_LAST_SECOND,
      STEP_DELETED,
      STEP_OTHER_FLOW,
    ])
    expect(rows[0]).toMatchObject({
      resource_id: 'table-1',
      ai_tools: 'create_step,update_step_parameters',
      has_setup_guide_config: true,
      shows_setup_guide: true,
      has_step_name: true,
      if_then_end_step_id: STEP_OTHER_FLOW,
      approval_reject_step_id: STEP_DELETED,
      parameters_version: 2,
    })
    expect(rows[1]).toMatchObject({
      ai_tools: null,
      has_setup_guide_config: true,
      shows_setup_guide: false,
      has_step_name: false,
      if_then_end_step_id: null,
      approval_reject_step_id: null,
      parameters_version: 1,
    })
    expect(rows[1].deleted_at).not.toBeNull()
    // The AI builder leaves an empty templateConfig, which shows no guide.
    // A structured parameter never becomes a resource id.
    expect(rows[2]).toMatchObject({
      has_setup_guide_config: false,
      shows_setup_guide: false,
      has_step_name: false,
      resource_id: null,
    })
  })

  it('reads the resource from the argument the catalog names', async () => {
    const window = sgtDayWindow('2026-11-10')
    const [unmapped] = await collect(fetchFlowStepPages(db, window, 50, {}))

    const [renamed] = await collect(
      fetchFlowStepPages(db, window, 50, { 'tiles.createTileRow': 'rowData' }),
    )

    expect(unmapped.map((row) => row.resource_id)).toStrictEqual([
      null,
      null,
      null,
    ])
    expect(renamed.map((row) => row.resource_id)).toStrictEqual([
      null,
      null,
      null,
    ])
  })

  it('pages a full copy by pipe, then step, without gaps', async () => {
    const pages = await collect(fetchFlowStepPages(db, null, 2))

    expect(pages.map((page) => page.map((row) => row.step_id))).toStrictEqual([
      [STEP_LAST_SECOND, STEP_DELETED],
      [STEP_NEXT_DAY, STEP_OTHER_FLOW],
    ])
    // A custom guide shows whatever the step's app-event.
    expect(pages[1][0].shows_setup_guide).toBeTruthy()
  })
})
