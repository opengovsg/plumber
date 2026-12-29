import type { Knex } from 'knex'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { finalAsOf } from '../execution-tables'
import { sgtDayWindow } from '../sgt-day'
import {
  fetchExecutionDaily,
  fetchExecutionInflight,
  fetchExecutionStepDaily,
} from '../tables/executions'
import type { ExecutionDailyRow } from '../tables/executions/schema'
import { connectTestDb } from './helpers/test-db'

const OWNER = '00000000-0000-0000-0000-00000000000a'
const FLOW = '00000000-0000-0000-0000-0000000000f1'
const STEP_1 = '00000000-0000-0000-0000-000000000051'
const STEP_2 = '00000000-0000-0000-0000-000000000052'

const DAY = '2026-11-10'

const sgt = (time: string) => new Date(`${time}+08:00`)

interface RunFixture {
  id: string
  createdAt: string
  status: 'success' | 'failure' | null
  testRun?: boolean
  // Each step attempt, in order: the step, its status, when it ran and its for-each iteration.
  attempts: [string, 'success' | 'failure' | null, string, number?][]
  // Rows saved before execution_steps had these columns.
  withoutAppKey?: boolean
  // The kind a StepError saves on each failed attempt. A plain Error saves none.
  errorKind?: string
}

let runNumber = 0

const runId = () =>
  `00000000-0000-0000-0000-${String(++runNumber).padStart(12, '0')}`

// Every run belongs to the same pipe, so each row's identity is its event, start day and duration.
const RUNS = {
  sameDay: {
    id: runId(),
    createdAt: '2026-11-10T01:00:00',
    status: 'success',
    withoutAppKey: true,
    attempts: [[STEP_1, 'success', '2026-11-10T01:00:05']],
  },
  // Iteration 1 fails while 2 and 3 keep running. Its retry succeeds after the day is final.
  forEachRetried: {
    id: runId(),
    createdAt: '2026-11-10T09:00:00',
    status: 'success',
    attempts: [
      [STEP_1, 'success', '2026-11-10T09:00:01'],
      [STEP_2, 'failure', '2026-11-10T09:00:05', 1],
      [STEP_2, 'success', '2026-11-10T09:00:06', 2],
      [STEP_2, 'success', '2026-11-10T09:00:08', 3],
      [STEP_2, 'success', '2026-11-15T10:00:00', 1],
    ],
  },
  delayed: {
    id: runId(),
    createdAt: '2026-11-10T02:00:00',
    status: 'success',
    attempts: [
      [STEP_1, 'success', '2026-11-10T02:00:01'],
      [STEP_2, 'success', '2026-11-13T02:00:01'],
    ],
  },
  // A third-party error body with its own kind key, which is not a Plumber kind.
  retriedAfterFinal: {
    id: runId(),
    errorKind: 'rate_limit',
    createdAt: '2026-11-10T03:00:00',
    status: 'success',
    attempts: [
      [STEP_1, 'failure', '2026-11-10T03:00:01'],
      [STEP_1, 'success', '2026-11-15T09:00:00'],
    ],
  },
  retriedBeforeFinal: {
    id: runId(),
    createdAt: '2026-11-10T04:00:00',
    status: 'success',
    attempts: [
      [STEP_1, 'failure', '2026-11-10T04:00:01'],
      [STEP_1, 'success', '2026-11-11T05:00:00'],
    ],
  },
  autoRetried: {
    id: runId(),
    createdAt: '2026-11-10T05:00:00',
    status: 'success',
    attempts: [
      [STEP_1, 'failure', '2026-11-10T05:00:01'],
      [STEP_1, 'success', '2026-11-10T05:05:00'],
    ],
  },
  waiting: {
    id: runId(),
    createdAt: '2026-11-10T06:00:00',
    status: null,
    attempts: [[STEP_1, 'success', '2026-11-10T06:00:01']],
  },
  startedTheDayBefore: {
    id: runId(),
    createdAt: '2026-11-09T09:00:00',
    status: 'success',
    attempts: [
      [STEP_1, 'success', '2026-11-09T09:00:01'],
      [STEP_2, 'success', '2026-11-10T10:00:00'],
    ],
  },
  failedTwice: {
    id: runId(),
    createdAt: '2026-11-10T07:00:00',
    status: 'failure',
    errorKind: 'config',
    attempts: [
      [STEP_1, 'failure', '2026-11-10T07:00:01'],
      [STEP_1, 'failure', '2026-11-14T07:00:01'],
    ],
  },
  testRun: {
    id: runId(),
    createdAt: '2026-11-10T08:00:00',
    status: 'success',
    testRun: true,
    attempts: [[STEP_1, 'success', '2026-11-10T08:00:01']],
  },
  // Test runs almost never get a status.
  openTestRun: {
    id: runId(),
    createdAt: '2026-11-10T08:30:00',
    status: null,
    testRun: true,
    attempts: [[STEP_1, 'success', '2026-11-10T08:30:01']],
  },
  waitingSinceSeptember: {
    id: runId(),
    createdAt: '2026-09-01T10:00:00',
    status: null,
    attempts: [[STEP_1, 'success', '2026-09-01T10:00:01']],
  },
  waitingSinceAugust: {
    id: runId(),
    createdAt: '2026-08-01T10:00:00',
    status: null,
    attempts: [[STEP_1, 'success', '2026-08-01T10:00:01']],
  },
} satisfies Record<string, RunFixture>

const final = (day: string) => ({
  window: sgtDayWindow(day),
  asOf: finalAsOf(day),
})

type DailyEvent = Pick<
  ExecutionDailyRow,
  'event' | 'start_day' | 'test_run' | 'duration_bucket' | 'count'
>

const sorted = <T>(rows: T[]) =>
  [...rows].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))

const events = (rows: DailyEvent[]): DailyEvent[] =>
  sorted(
    rows.map(({ event, start_day, test_run, duration_bucket, count }) => ({
      event,
      start_day,
      test_run,
      duration_bucket,
      count,
    })),
  )

describe('execution tables against the migrated schema', () => {
  let db: Knex

  beforeAll(async () => {
    db = connectTestDb()
    await db.raw(
      'TRUNCATE users, flows, steps, executions, execution_steps CASCADE',
    )
    await db('users').insert({ id: OWNER, email: 'owner@tech.gov.sg' })
    await db('flows').insert({ id: FLOW, name: 'pipe', user_id: OWNER })
    await db('steps').insert(
      [STEP_1, STEP_2].map((id, i) => ({
        id,
        flow_id: FLOW,
        type: 'action',
        position: i + 2,
        app_key: 'postman',
        key: 'sendTransactionalEmail',
        status: 'completed',
      })),
    )
    const runs: RunFixture[] = Object.values(RUNS)
    await db('executions').insert(
      runs.map((run) => ({
        id: run.id,
        flow_id: FLOW,
        test_run: run.testRun ?? false,
        status: run.status,
        created_at: sgt(run.createdAt),
      })),
    )
    await db('execution_steps').insert(
      runs.flatMap((run) =>
        run.attempts.map(([stepId, status, at, iteration]) => ({
          execution_id: run.id,
          step_id: stepId,
          status,
          app_key: run.withoutAppKey ? null : 'postman',
          key: run.withoutAppKey ? null : 'sendTransactionalEmail',
          metadata: iteration === undefined ? {} : { iteration },
          error_details:
            status === 'failure'
              ? run.errorKind
                ? { name: 'StepError', kind: run.errorKind }
                : { error: 'plain error' }
              : null,
          created_at: sgt(at),
        })),
      ),
    )
  })

  afterAll(async () => {
    await db.destroy()
  })

  it('counts each run on the days it started and finished', async () => {
    const rows = await fetchExecutionDaily(db, final(DAY))

    expect(
      rows.every((row) => row.flow_id === FLOW && row.owner_user_id === OWNER),
    ).toBe(true)
    expect(events(rows)).toStrictEqual(
      events([
        // Every run created on the day except the test runs. Test runs only start.
        {
          event: 'started',
          start_day: DAY,
          test_run: false,
          duration_bucket: null,
          count: 8,
        },
        {
          event: 'started',
          start_day: DAY,
          test_run: true,
          duration_bucket: null,
          count: 2,
        },
        {
          event: 'succeeded',
          start_day: DAY,
          test_run: false,
          duration_bucket: '<1m',
          count: 1,
        },
        {
          event: 'succeeded',
          start_day: DAY,
          test_run: false,
          duration_bucket: '1m-1h',
          count: 1,
        },
        {
          event: 'succeeded',
          start_day: '2026-11-09',
          test_run: false,
          duration_bucket: '1d-7d',
          count: 1,
        },
        // The runs retried after their day was final, and the one that failed twice.
        {
          event: 'failed',
          start_day: DAY,
          test_run: false,
          duration_bucket: '<1m',
          count: 3,
        },
      ]),
    )
  })

  // Test data is too small for Postgres to choose the seq scan, so this pins the fence instead.
  it('reads each finished run behind an OFFSET 0 fence', async () => {
    const statements: string[] = []
    const record = (query: { sql: string }) => statements.push(query.sql)
    db.on('query', record)
    await fetchExecutionDaily(db, final(DAY))
    db.off('query', record)

    expect(
      statements.filter((sql) =>
        /CROSS JOIN LATERAL \(\(select .+ OFFSET 0\) AS a/s.test(sql),
      ),
    ).toHaveLength(1)
  })

  it('puts a run that waited on a Delay on the day it finished', async () => {
    expect(
      events(await fetchExecutionDaily(db, final('2026-11-13'))),
    ).toStrictEqual([
      {
        event: 'succeeded',
        start_day: DAY,
        test_run: false,
        duration_bucket: '1d-7d',
        count: 1,
      },
    ])
  })

  it('counts a retry before the day is final as a plain success', async () => {
    expect(
      events(await fetchExecutionDaily(db, final('2026-11-11'))),
    ).toStrictEqual([
      {
        event: 'succeeded',
        start_day: DAY,
        test_run: false,
        duration_bucket: '1d-7d',
        count: 1,
      },
    ])
  })

  it('replaces a final failure when a later retry succeeds, and keeps a repeated failure out', async () => {
    expect(
      events(await fetchExecutionDaily(db, final('2026-11-14'))),
    ).toStrictEqual([])
    // The plain run and the for-each run.
    expect(
      events(await fetchExecutionDaily(db, final('2026-11-15'))),
    ).toStrictEqual([
      {
        event: 'retry_succeeded',
        start_day: DAY,
        test_run: false,
        duration_bucket: '1d-7d',
        count: 2,
      },
    ])
  })

  it('counts a failure in a provisional file until a retry arrives', async () => {
    const beforeRetry = await fetchExecutionDaily(db, {
      window: sgtDayWindow(DAY),
      asOf: sgt('2026-11-11T01:00:00'),
    })

    expect(
      events(beforeRetry).filter((row) => row.event === 'failed'),
    ).toStrictEqual([
      {
        event: 'failed',
        start_day: DAY,
        test_run: false,
        duration_bucket: '<1m',
        count: 4,
      },
    ])
  })

  it('counts each step attempt on the day it ran, marking retried attempts', async () => {
    const rows = await fetchExecutionStepDaily(db, final(DAY))

    const summary = sorted(
      rows.map(({ step_id, status, error_kind, retried, test_run, count }) => ({
        step_id,
        status,
        error_kind,
        retried,
        test_run,
        count,
      })),
    )

    expect(summary).toStrictEqual(
      sorted([
        // The auto-retried run, and the run retried the next day, before as_of.
        {
          step_id: STEP_1,
          status: 'failure',
          error_kind: null,
          retried: true,
          test_run: false,
          count: 2,
        },
        // The run retried after as_of, whose error body carries an unknown kind.
        {
          step_id: STEP_1,
          status: 'failure',
          error_kind: null,
          retried: false,
          test_run: false,
          count: 1,
        },
        // The run that failed twice on a configuration error.
        {
          step_id: STEP_1,
          status: 'failure',
          error_kind: 'config',
          retried: false,
          test_run: false,
          count: 1,
        },
        {
          step_id: STEP_1,
          status: 'success',
          error_kind: null,
          retried: false,
          test_run: false,
          count: 5,
        },
        {
          step_id: STEP_1,
          status: 'success',
          error_kind: null,
          retried: false,
          test_run: true,
          count: 2,
        },
        // The for-each iteration retried after as_of.
        {
          step_id: STEP_2,
          status: 'failure',
          error_kind: null,
          retried: false,
          test_run: false,
          count: 1,
        },
        // The run that started the day before, and the for-each iterations that passed.
        // The delayed run's second step ran on 13 Nov.
        {
          step_id: STEP_2,
          status: 'success',
          error_kind: null,
          retried: false,
          test_run: false,
          count: 3,
        },
      ]),
    )
    // One run's rows predate the app_key and key columns, so they come from the step.
    expect(
      rows.every(
        (row) =>
          row.app_key === 'postman' &&
          row.action_key === 'sendTransactionalEmail',
      ),
    ).toBe(true)
  })

  it('snapshots open real runs with their last step and age', async () => {
    const openRun = {
      flow_id: FLOW,
      owner_user_id: OWNER,
      last_app_key: 'postman',
      last_action_key: 'sendTransactionalEmail',
      last_step_status: 'success',
      count: 1,
    }

    expect(
      sorted(await fetchExecutionInflight(db, sgt('2026-11-16T00:00:00'))),
    ).toStrictEqual(
      sorted([
        { ...openRun, age_bucket: '1d-7d' },
        { ...openRun, age_bucket: '30d-90d' },
        { ...openRun, age_bucket: '>90d' },
      ]),
    )
  })
})

describe('execution owner across a pipe transfer', () => {
  const OLD_OWNER = '00000000-0000-0000-0000-0000000000a1'
  const NEW_OWNER = '00000000-0000-0000-0000-0000000000a2'
  const MOVED_FLOW = '00000000-0000-0000-0000-0000000000f9'
  const BEFORE = '00000000-0000-0000-0000-0000000000b1'
  const AFTER = '00000000-0000-0000-0000-0000000000b2'
  const START_DAY = '2026-11-20'
  const FINISH_DAY = '2026-11-21'
  let db: Knex

  beforeAll(async () => {
    db = connectTestDb()
    await db.raw(
      'TRUNCATE users, flows, steps, executions, execution_steps, flow_transfers CASCADE',
    )
    await db('users').insert([
      { id: OLD_OWNER, email: 'old-owner@tech.gov.sg' },
      { id: NEW_OWNER, email: 'new-owner@tech.gov.sg' },
    ])
    await db('flows').insert({
      id: MOVED_FLOW,
      name: 'moved',
      user_id: NEW_OWNER,
    })
    await db('steps').insert({
      id: STEP_1,
      flow_id: MOVED_FLOW,
      type: 'action',
      position: 2,
      app_key: 'postman',
      key: 'sendTransactionalEmail',
      status: 'completed',
    })
    await db('flow_transfers').insert([
      {
        flow_id: MOVED_FLOW,
        old_owner_id: OLD_OWNER,
        new_owner_id: NEW_OWNER,
        status: 'approved',
        created_at: sgt('2026-11-20T11:00:00'),
        updated_at: sgt('2026-11-20T12:00:00'),
      },
      // Only an approval moves the pipe.
      {
        flow_id: MOVED_FLOW,
        old_owner_id: NEW_OWNER,
        new_owner_id: OLD_OWNER,
        status: 'rejected',
        created_at: sgt('2026-11-20T09:00:00'),
        updated_at: sgt('2026-11-20T09:30:00'),
      },
    ])
    await db('executions').insert([
      {
        id: BEFORE,
        flow_id: MOVED_FLOW,
        status: 'success',
        test_run: false,
        created_at: sgt('2026-11-20T10:00:00'),
      },
      {
        id: AFTER,
        flow_id: MOVED_FLOW,
        status: 'success',
        test_run: false,
        created_at: sgt('2026-11-20T13:00:00'),
      },
    ])
    await db('execution_steps').insert([
      {
        execution_id: BEFORE,
        step_id: STEP_1,
        status: 'success',
        metadata: {},
        created_at: sgt('2026-11-21T09:00:00'),
      },
      {
        execution_id: AFTER,
        step_id: STEP_1,
        status: 'success',
        metadata: {},
        created_at: sgt('2026-11-21T09:00:00'),
      },
    ])
  })

  afterAll(async () => {
    await db.destroy()
  })

  it('keeps every row of a run with the owner it started under', async () => {
    const started = await fetchExecutionDaily(db, final(START_DAY))
    const finished = await fetchExecutionDaily(db, final(FINISH_DAY))
    const steps = await fetchExecutionStepDaily(db, final(FINISH_DAY))

    const owners = (rows: { owner_user_id: string | null }[]) =>
      rows.map((row) => row.owner_user_id).sort()

    expect(started.every((row) => row.event === 'started')).toBe(true)
    expect(owners(started)).toStrictEqual([OLD_OWNER, NEW_OWNER])
    expect(owners(finished)).toStrictEqual([OLD_OWNER, NEW_OWNER])
    expect(owners(steps)).toStrictEqual([OLD_OWNER, NEW_OWNER])
  })
})

describe('execution owner across several pipe transfers', () => {
  const FIRST = '00000000-0000-0000-0000-0000000000d1'
  const SECOND = '00000000-0000-0000-0000-0000000000d2'
  const TIED = '00000000-0000-0000-0000-0000000000d3'
  const CURRENT = '00000000-0000-0000-0000-0000000000d4'
  const PIPE = '00000000-0000-0000-0000-0000000000fd'

  // Ties on updated_at go to the lower transfer id.
  const TRANSFERS: [string, string, string, string][] = [
    [
      '00000000-0000-0000-0000-0000000000e1',
      FIRST,
      SECOND,
      '2026-11-20T12:00:00',
    ],
    [
      '00000000-0000-0000-0000-0000000000e2',
      SECOND,
      CURRENT,
      '2026-11-20T14:00:00',
    ],
    [
      '00000000-0000-0000-0000-0000000000e3',
      TIED,
      CURRENT,
      '2026-11-20T14:00:00',
    ],
  ]

  const RUN_STARTS: [string, string][] = [
    ['2026-11-20T10:00:00', FIRST],
    ['2026-11-20T12:00:00', SECOND],
    ['2026-11-20T13:00:00', SECOND],
    ['2026-11-20T14:00:00', CURRENT],
    ['2026-11-20T15:00:00', CURRENT],
  ]

  let db: Knex

  beforeAll(async () => {
    db = connectTestDb()
    await db.raw(
      'TRUNCATE users, flows, steps, executions, execution_steps, flow_transfers CASCADE',
    )
    await db('users').insert(
      [FIRST, SECOND, TIED, CURRENT].map((id) => ({
        id,
        email: `${id.slice(-2)}@tech.gov.sg`,
      })),
    )
    await db('flows').insert({ id: PIPE, name: 'moved', user_id: CURRENT })
    await db('steps').insert({
      id: STEP_1,
      flow_id: PIPE,
      type: 'action',
      position: 2,
      app_key: 'postman',
      key: 'sendTransactionalEmail',
      status: 'completed',
    })
    await db('flow_transfers').insert(
      TRANSFERS.map(([id, oldOwner, newOwner, approvedAt]) => ({
        id,
        flow_id: PIPE,
        old_owner_id: oldOwner,
        new_owner_id: newOwner,
        status: 'approved',
        created_at: sgt('2026-11-19T09:00:00'),
        updated_at: sgt(approvedAt),
      })),
    )

    const runs = RUN_STARTS.map(([startedAt]) => ({
      id: runId(),
      flow_id: PIPE,
      status: 'success',
      test_run: false,
      created_at: sgt(startedAt),
    }))

    await db('executions').insert(runs)
    await db('execution_steps').insert(
      runs.map((run) => ({
        execution_id: run.id,
        step_id: STEP_1,
        status: 'success',
        metadata: {},
        created_at: sgt('2026-11-21T09:00:00'),
      })),
    )
    // Starts the day before the queried days, so only the inflight snapshot sees it.
    await db('executions').insert({
      id: runId(),
      flow_id: PIPE,
      status: null,
      test_run: false,
      created_at: sgt('2026-11-19T10:00:00'),
    })
  })

  afterAll(async () => {
    await db.destroy()
  })

  it('keeps an open run with the owner it started under', async () => {
    expect(
      await fetchExecutionInflight(db, sgt('2026-11-21T00:00:00')),
    ).toEqual([expect.objectContaining({ owner_user_id: FIRST, count: 1 })])
  })

  it('names the owner of each span between approvals', async () => {
    const expected = RUN_STARTS.map(([, owner]) => owner).sort()

    const owners = (rows: { owner_user_id: string | null; count: number }[]) =>
      rows.flatMap((row) => Array(row.count).fill(row.owner_user_id)).sort()

    expect(owners(await fetchExecutionDaily(db, final('2026-11-20')))).toEqual(
      expected,
    )
    const finished = await fetchExecutionDaily(db, final('2026-11-21'))
    expect(owners(finished)).toEqual(expected)
    expect(
      owners(await fetchExecutionStepDaily(db, final('2026-11-21'))),
    ).toEqual(expected)
  })
})

describe('execution_inflight snapshot time', () => {
  const SNAPSHOT_OWNER = '00000000-0000-0000-0000-0000000000c1'
  const SNAPSHOT_FLOW = '00000000-0000-0000-0000-0000000000fc'
  let db: Knex

  beforeAll(async () => {
    db = connectTestDb()
    await db.raw('TRUNCATE users, flows, executions, execution_steps CASCADE')
    await db('users').insert({ id: SNAPSHOT_OWNER, email: 'snap@tech.gov.sg' })
    await db('flows').insert({
      id: SNAPSHOT_FLOW,
      name: 'snapshot',
      user_id: SNAPSHOT_OWNER,
    })
  })

  afterAll(async () => {
    await db.destroy()
  })

  it('counts a run that started after the export began', async () => {
    // The nightly export starts long before the snapshot query runs.
    await db('executions').insert({
      flow_id: SNAPSHOT_FLOW,
      test_run: false,
      status: null,
      created_at: db.fn.now(),
    })

    await expect(fetchExecutionInflight(db)).resolves.toStrictEqual([
      expect.objectContaining({
        flow_id: SNAPSHOT_FLOW,
        owner_user_id: SNAPSHOT_OWNER,
        last_step_status: null,
        age_bucket: '<1m',
        count: 1,
      }),
    ])
  })
})
