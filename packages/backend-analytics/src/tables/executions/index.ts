import { BaseExecution, BaseExecutionStep } from '@plumber/backend-models'
import type { Knex } from 'knex'
import { z } from 'zod'

import type { SgtDayWindow } from '../../sgt-day'
import {
  executionDailyRowSchema,
  executionInflightRowSchema,
  executionStepDailyRowSchema,
} from './schema'
import type {
  ExecutionDailyRow,
  ExecutionInflightRow,
  ExecutionStepDailyRow,
} from './schema'

const SGT = 'Asia/Singapore'

// The Singapore midnight that starts a timestamp's day. Singapore has no daylight saving.
const sgtDayStart = (column: string) =>
  `(date_trunc('day', ${column} AT TIME ZONE '${SGT}') AT TIME ZONE '${SGT}')`

export const FINAL_LAG_DAYS = 2

// A run's rows land in files written days apart, so the live owner would split one run across a transfer.
// Approval sets the transfer's updated_at, so each approval closes its old owner's span since the previous approval.
// IMPORTANT: join the spans once. A per-row lookup scans flow_transfers once per row, since no index covers approved transfers.
const ownerSpanJoin = (flowId: string, startedAt: string) => `LEFT JOIN (
    SELECT flow_id, old_owner_id, updated_at AS to_at,
      lag(updated_at, 1, '-infinity') OVER (PARTITION BY flow_id ORDER BY updated_at, id) AS from_at
    FROM flow_transfers
    WHERE status = 'approved'
  ) AS owner_span ON owner_span.flow_id = ${flowId}
    AND ${startedAt} >= owner_span.from_at AND ${startedAt} < owner_span.to_at`

// Needs `ownerSpanJoin` and the run's flow joined as `f`.
const OWNER_AT_START_SQL = 'coalesce(owner_span.old_owner_id, f.user_id)'

// One list for run durations and open-run ages, so their charts line up and a view can merge buckets.
const TIME_BUCKETS = [
  { below: '1 minute', label: '<1m' },
  { below: '1 hour', label: '1m-1h' },
  { below: '1 day', label: '1h-1d' },
  { below: '7 days', label: '1d-7d' },
  { below: '30 days', label: '7d-30d' },
  { below: '90 days', label: '30d-90d' },
]

const timeBucketSql = (interval: string) => `CASE
${TIME_BUCKETS.map(({ below, label }) => `  WHEN ${interval} < interval '${below}' THEN '${label}'`).join('\n')}
  ELSE '>90d'
END`

/**
 * Reads one Singapore day, as the database stood at `asOf`.
 *
 * A provisional file reads at the time of the run. The final file reads at the start of the day after next.
 */
export interface ExecutionDayQuery {
  window: SgtDayWindow
  asOf: Date
}

// A run waiting on a Delay or an MRF submission saves each step when it runs, so its later steps land on later days.
const runsOnDay = (trx: Knex.Transaction, { window }: ExecutionDayQuery) =>
  BaseExecutionStep.query(trx)
    .withSoftDeleted()
    .distinct('execution_id')
    .where('created_at', '>=', window.start)
    .where('created_at', '<', window.end)
    .toKnexQuery()

const runAttempts = (
  trx: Knex.Transaction,
  { asOf }: ExecutionDayQuery,
  from?: Date,
) => {
  const attempts = BaseExecutionStep.query(trx)
    .withSoftDeleted()
    .alias('es')
    .select(
      'es.id',
      'es.step_id',
      trx.raw(`es.metadata ->> 'iteration' AS iteration`),
      'es.status',
      'es.created_at',
      'es.app_key',
      'es.key',
      trx.raw(`es.error_details ->> 'kind' AS error_kind`),
    )
    .whereColumn('es.execution_id', 'd.execution_id')
    .where('es.created_at', '<', asOf)

  if (from) {
    return attempts.where('es.created_at', '>=', from).toKnexQuery()
  }

  // IMPORTANT: OFFSET 0 stops Postgres flattening the lateral into a join that seq-scans all of execution_steps. Knex drops .offset(0).
  return trx.raw('(? OFFSET 0)', [attempts.toKnexQuery()])
}

const NEXT_ATTEMPT_AT = `lead(a.created_at) OVER (PARTITION BY d.execution_id, a.step_id, a.iteration ORDER BY a.created_at, a.id) AS next_attempt_at`

// IMPORTANT: a retry reopens a failed run. A manual retry is allowed for 30 days, and an automatic one can wait days. When an earlier final file already holds
// its failure, the retry's outcome replaces that row instead of adding one.
// For-each iterations keep saving rows after one fails, so a failure is any attempt not yet retried, not the last row.
const finishedRunsQuery = (trx: Knex.Transaction, query: ExecutionDayQuery) => {
  const { window, asOf } = query

  const attempts = trx
    .from('day_runs as d')
    .select(
      'd.execution_id',
      'a.id',
      'a.status',
      'a.created_at',
      trx.raw(NEXT_ATTEMPT_AT),
      trx.raw(
        'lead(a.created_at) OVER (PARTITION BY d.execution_id ORDER BY a.created_at, a.id) AS next_at',
      ),
      trx.raw(
        'row_number() OVER (PARTITION BY d.execution_id ORDER BY a.created_at DESC, a.id DESC) AS rank_desc',
      ),
    )
    .joinRaw('CROSS JOIN LATERAL ? AS a', [runAttempts(trx, query)])

  const failureState = trx.from('attempts').select(
    '*',
    trx.raw(`max(CASE WHEN status = 'failure' THEN coalesce(next_attempt_at, 'infinity') END)
      OVER (PARTITION BY execution_id ORDER BY created_at, id ROWS UNBOUNDED PRECEDING) > created_at AS failed_here`),
  )

  const runs = trx
    .from('failure_state')
    .select(
      'execution_id',
      trx.raw('max(created_at) FILTER (WHERE rank_desc = 1) AS last_at'),
      trx.raw(
        'coalesce(bool_or(failed_here) FILTER (WHERE rank_desc = 1), false) AS failed_at_last',
      ),
      trx.raw(`coalesce(bool_or(failed_here) FILTER (
        WHERE rank_desc > 1
          AND next_at >= ${sgtDayStart('created_at')} + interval '${FINAL_LAG_DAYS} days'
      ), false) AS failure_counted`),
    )
    .groupBy('execution_id')

  // Rows after as_of mean the database has moved on, so its current status is not the status at as_of.
  const laterRows = BaseExecutionStep.query(trx)
    .withSoftDeleted()
    .alias('x')
    .select(trx.raw('1'))
    .whereColumn('x.execution_id', 'r.execution_id')
    .where('x.created_at', '>=', asOf)
    .toKnexQuery()

  const outcomes = BaseExecution.query(trx)
    .withSoftDeleted()
    .alias('e')
    .select(
      'r.*',
      'e.flow_id',
      'e.test_run',
      'e.created_at as started_at',
      trx.raw(`CASE
        WHEN NOT later.has_rows AND e.status = 'success' THEN 'success'
        WHEN r.failed_at_last THEN 'failure'
        WHEN NOT later.has_rows AND e.status = 'failure' THEN 'failure'
      END AS outcome`),
    )
    .join('runs as r', 'r.execution_id', 'e.id')
    .joinRaw('CROSS JOIN LATERAL (SELECT EXISTS ? AS has_rows) later', [
      laterRows,
    ])
    .where('r.last_at', '>=', window.start)
    .where('r.last_at', '<', window.end)
    .where('e.test_run', false)
    .toKnexQuery()

  return trx
    .with('day_runs', runsOnDay(trx, query))
    .with('attempts', attempts)
    .with('failure_state', failureState)
    .with('runs', runs)
    .with('outcomes', outcomes)
    .from('outcomes as o')
    .select(
      trx.raw(
        `to_char(o.started_at AT TIME ZONE '${SGT}', 'YYYY-MM-DD') AS start_day`,
      ),
      trx.raw(`CASE
        WHEN o.outcome = 'success' AND o.failure_counted THEN 'retry_succeeded'
        WHEN o.outcome = 'success' THEN 'succeeded'
        ELSE 'failed'
      END AS event`),
      'o.flow_id',
      trx.raw(`${OWNER_AT_START_SQL} AS owner_user_id`),
      'o.test_run',
      trx.raw(
        `${timeBucketSql('(o.last_at - o.started_at)')} AS duration_bucket`,
      ),
    )
    .count('* as count')
    .leftJoin('flows as f', 'f.id', 'o.flow_id')
    .joinRaw(ownerSpanJoin('o.flow_id', 'o.started_at'))
    .where((where) =>
      where
        .where('o.outcome', 'success')
        .orWhere((failed) =>
          failed
            .where('o.outcome', 'failure')
            .where('o.failure_counted', false),
        ),
    )
    .groupByRaw('1, 2, 3, 4, 5, 6')
}

// Rows saved before execution_steps had app_key (Mar 2023) or key (Jun 2025) take the step's current app-action.
const stepAttemptsQuery = (trx: Knex.Transaction, query: ExecutionDayQuery) => {
  const attempts = trx
    .from('day_runs as d')
    .select(
      'd.execution_id',
      'a.step_id',
      'a.app_key',
      'a.key',
      'a.status',
      'a.error_kind',
      'a.created_at',
      trx.raw(NEXT_ATTEMPT_AT),
    )
    .joinRaw('CROSS JOIN LATERAL ? AS a', [
      runAttempts(trx, query, query.window.start),
    ])

  return BaseExecution.query(trx)
    .withSoftDeleted()
    .alias('e')
    .with('day_runs', runsOnDay(trx, query))
    .with('attempts', attempts)
    .select(
      'e.flow_id',
      'a.step_id',
      trx.raw(`${OWNER_AT_START_SQL} AS owner_user_id`),
      trx.raw('coalesce(a.app_key, s.app_key) AS app_key'),
      trx.raw('coalesce(a.key, s.key) AS action_key'),
      'e.test_run',
      'a.status',
      // Only a StepError saves a kind, since 27 Oct 2026. A JSON error body can carry its own kind key, so only known kinds pass.
      trx.raw(`CASE
        WHEN a.status = 'failure' AND a.error_kind IN ('config', 'third-party', 'internal') THEN a.error_kind
      END AS error_kind`),
      trx.raw('a.next_attempt_at IS NOT NULL AS retried'),
    )
    .count('* as count')
    .join('attempts as a', 'a.execution_id', 'e.id')
    .leftJoin('flows as f', 'f.id', 'e.flow_id')
    .joinRaw(ownerSpanJoin('e.flow_id', 'e.created_at'))
    .leftJoin('steps as s', 's.id', 'a.step_id')
    .where('a.created_at', '<', query.window.end)
    .groupByRaw('1, 2, 3, 4, 5, 6, 7, 8, 9')
    .toKnexQuery()
}

// IMPORTANT: executions has no index on status, so this scans the table once a night on the reader.
// Test runs never get a status, so they would pile up here as open forever.
// IMPORTANT: the cutoff and ages read the statement's own start time. An earlier timestamp would drop runs started since and misplace runs that moved on.
const inflightQuery = (trx: Knex.Transaction, asOf: Date | null) => {
  const lastStep = BaseExecutionStep.query(trx)
    .withSoftDeleted()
    .alias('es')
    .select('es.step_id', 'es.app_key', 'es.key', 'es.status')
    .whereColumn('es.execution_id', 'e.id')
    .whereColumn('es.created_at', '<', 'snapshot.at')
    .orderBy([
      { column: 'es.created_at', order: 'desc' },
      { column: 'es.id', order: 'desc' },
    ])
    .limit(1)
    .toKnexQuery()

  return BaseExecution.query(trx)
    .withSoftDeleted()
    .alias('e')
    .with(
      'snapshot',
      trx.raw(
        'SELECT coalesce(CAST(? AS timestamptz), statement_timestamp()) AS at',
        [asOf],
      ),
    )
    .select(
      'e.flow_id',
      trx.raw(`${OWNER_AT_START_SQL} AS owner_user_id`),
      trx.raw('coalesce(ls.app_key, s.app_key) AS last_app_key'),
      trx.raw('coalesce(ls.key, s.key) AS last_action_key'),
      'ls.status as last_step_status',
      trx.raw(`${timeBucketSql('(snapshot.at - e.created_at)')} AS age_bucket`),
    )
    .count('* as count')
    .joinRaw('CROSS JOIN snapshot')
    .joinRaw('LEFT JOIN LATERAL ? AS ls ON true', [lastStep])
    .leftJoin('steps as s', 's.id', 'ls.step_id')
    .leftJoin('flows as f', 'f.id', 'e.flow_id')
    .joinRaw(ownerSpanJoin('e.flow_id', 'e.created_at'))
    .whereNull('e.status')
    .where('e.test_run', false)
    .whereColumn('e.created_at', '<', 'snapshot.at')
    .groupByRaw('1, 2, 3, 4, 5, 6')
    .toKnexQuery()
}

const startedRunsQuery = (
  trx: Knex.Transaction,
  { window }: ExecutionDayQuery,
) =>
  BaseExecution.query(trx)
    .withSoftDeleted()
    .alias('e')
    .select(
      trx.raw(
        `to_char(e.created_at AT TIME ZONE '${SGT}', 'YYYY-MM-DD') AS start_day`,
      ),
      trx.raw(`'started' AS event`),
      'e.flow_id',
      trx.raw(`${OWNER_AT_START_SQL} AS owner_user_id`),
      'e.test_run',
      trx.raw('NULL AS duration_bucket'),
    )
    .count('* as count')
    .leftJoin('flows as f', 'f.id', 'e.flow_id')
    .joinRaw(ownerSpanJoin('e.flow_id', 'e.created_at'))
    .where('e.created_at', '>=', window.start)
    .where('e.created_at', '<', window.end)
    .groupByRaw('1, 2, 3, 4, 5, 6')
    .toKnexQuery()

// The export runs before archival in one task, so a slow query must not hold archival up all night.
export const EXECUTION_QUERY_TIMEOUT_MS = 10 * 60 * 1000

// Knex returns the rows in the snake_case the row schemas read.
// IMPORTANT: every model read keeps soft-deleted rows. Deleting a flow soft-deletes its runs, and they still happened.
const readRows = (
  db: Knex,
  build: (trx: Knex.Transaction) => Knex.QueryBuilder,
): Promise<unknown[]> =>
  db.transaction(async (trx) => {
    await trx.raw(`SET LOCAL statement_timeout = ${EXECUTION_QUERY_TIMEOUT_MS}`)

    return build(trx)
  })

/**
 * Runs that started on the day, and runs whose last step falls on the day and that ended then.
 *
 * Each row lands on the day its event happened, so a run that waits for days on a Delay or an MRF step is counted once each way.
 */
export const fetchExecutionDaily = async (
  db: Knex,
  query: ExecutionDayQuery,
): Promise<ExecutionDailyRow[]> => {
  const [started, finished] = await Promise.all([
    readRows(db, (trx) => startedRunsQuery(trx, query)),
    readRows(db, (trx) => finishedRunsQuery(trx, query)),
  ])

  return z.array(executionDailyRowSchema).parse([...started, ...finished])
}

export const fetchExecutionStepDaily = async (
  db: Knex,
  query: ExecutionDayQuery,
): Promise<ExecutionStepDailyRow[]> =>
  z
    .array(executionStepDailyRowSchema)
    .parse(await readRows(db, (trx) => stepAttemptsQuery(trx, query)))

// Tests pin `asOf`. The nightly snapshot leaves it unset, so it reads at query time.
export const fetchExecutionInflight = async (
  db: Knex,
  asOf: Date | null = null,
): Promise<ExecutionInflightRow[]> =>
  z
    .array(executionInflightRowSchema)
    .parse(await readRows(db, (trx) => inflightQuery(trx, asOf)))
