import { Knex } from 'knex'

const CREATED_AT_INDEX = 'execution_steps_created_at_index'
const STEP_ID_INDEX = 'execution_steps_step_id_index'

async function createIndexConcurrently(
  knex: Knex,
  indexName: string,
  columns: string,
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
    `CREATE INDEX CONCURRENTLY IF NOT EXISTS ${indexName} ON execution_steps ${columns}`,
  )
}

/**
 * Postgres can walk a created_at btree backwards for a step's newest row, and
 * that scan held the server's connection pool for minutes.
 *
 * The (step_id, created_at) and BRIN created_at indexes replace both.
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ${CREATED_AT_INDEX}`)
  await knex.raw(`DROP INDEX CONCURRENTLY IF EXISTS ${STEP_ID_INDEX}`)
}

// IMPORTANT: redeploy the expression-sort getLastExecutionStep and drain this release first. The plain sort can walk the restored created_at btree backwards.
export async function down(knex: Knex): Promise<void> {
  await createIndexConcurrently(knex, STEP_ID_INDEX, '(step_id)')
  await createIndexConcurrently(knex, CREATED_AT_INDEX, '(created_at)')
}

export const config = { transaction: false }
