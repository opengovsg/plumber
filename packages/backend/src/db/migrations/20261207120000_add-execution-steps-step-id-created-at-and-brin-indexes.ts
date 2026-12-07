import { Knex } from 'knex'

const STEP_ID_CREATED_AT_INDEX = 'execution_steps_step_id_created_at_index'
const CREATED_AT_BRIN_INDEX = 'execution_steps_created_at_brin_index'

/**
 * Returns the n_distinct override for execution_steps.step_id, or null when the
 * table has no statistics yet.
 *
 * The sampled estimate undercounts rarely run steps by over 100x in prod. That
 * made a backward created_at walk look cheap for getLastExecutionStep.
 */
export function getStepIdNDistinct(
  stepCount: number,
  reltuples: number,
): number | null {
  if (stepCount <= 0 || reltuples <= 0) {
    return null
  }
  // IMPORTANT: a positive count, because archival deletes rows but keeps their steps, and a negative fraction would shrink with the rows.
  return Math.min(stepCount, Math.floor(reltuples))
}

async function createIndexConcurrently(
  knex: Knex,
  indexName: string,
  definition: string,
): Promise<void> {
  // A canceled or failed CREATE INDEX CONCURRENTLY leaves an invalid index that IF NOT EXISTS would keep.
  const { rows } = await knex.raw<{ rows: { indisvalid: boolean }[] }>(
    `SELECT i.indisvalid
     FROM pg_index i
     JOIN pg_class c ON c.oid = i.indexrelid
     JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE c.relname = ? AND n.nspname = current_schema()`,
    [indexName],
  )
  if (rows.length > 0 && !rows[0].indisvalid) {
    await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ${indexName}`)
  }

  await knex.raw(
    `CREATE INDEX CONCURRENTLY IF NOT EXISTS ${indexName} ON execution_steps ${definition}`,
  )
}

/**
 * Lets getLastExecutionStep read only a step's newest row, and lets the
 * analytics day export filter by created_at with an index that cannot sort.
 */
export async function up(knex: Knex): Promise<void> {
  const { rows } = await knex.raw<{
    rows: { step_count: string; reltuples: number }[]
  }>(
    `SELECT (SELECT count(*) FROM steps) AS step_count,
       (SELECT reltuples FROM pg_class WHERE oid = 'execution_steps'::regclass) AS reltuples`,
  )
  const nDistinct = getStepIdNDistinct(
    Number(rows[0].step_count),
    Number(rows[0].reltuples),
  )
  if (nDistinct !== null) {
    await knex.raw(
      `ALTER TABLE execution_steps ALTER COLUMN step_id SET (n_distinct = ${nDistinct})`,
    )
    await knex.raw('ANALYZE execution_steps (step_id)')
  }

  await createIndexConcurrently(
    knex,
    STEP_ID_CREATED_AT_INDEX,
    '(step_id, created_at)',
  )
  // minmax_multi keeps a block range selective after archival frees space that new rows then fill.
  // IMPORTANT: without autosummarize, every query reads all pages added since the last vacuum.
  await createIndexConcurrently(
    knex,
    CREATED_AT_BRIN_INDEX,
    'USING brin (created_at timestamptz_minmax_multi_ops) WITH (autosummarize = on)',
  )
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ${CREATED_AT_BRIN_INDEX}`)
  await knex.raw(
    `DROP INDEX CONCURRENTLY IF EXISTS ${STEP_ID_CREATED_AT_INDEX}`,
  )
  await knex.raw(
    'ALTER TABLE execution_steps ALTER COLUMN step_id RESET (n_distinct)',
  )
  await knex.raw('ANALYZE execution_steps (step_id)')
}

export const config = { transaction: false }
