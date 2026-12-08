import knex from 'knex'
import type { Knex } from 'knex'
import pg from 'pg'

import { archivalConfig } from './config'

// Parse BIGINT columns as JS numbers, not strings.
// Mirrors backend's config/knex-config.ts.
pg.types.setTypeParser(20, 'text', parseInt)

export const archivalDb: Knex = knex({
  client: 'pg',
  connection: {
    host: archivalConfig.postgresHost,
    port: archivalConfig.postgresPort,
    user: archivalConfig.postgresUsername,
    password: archivalConfig.postgresPassword,
    database: archivalConfig.postgresDatabase,
    ssl: archivalConfig.postgresEnableSsl
      ? { rejectUnauthorized: false }
      : false,
  } satisfies pg.ClientConfig,
  pool: { min: 0, max: 12 },
  // IMPORTANT: knex otherwise writes bound values, such as user emails, into a failed query's message.
  compileSqlOnError: false,
})

// Reader connection. Used for archival's eligibility scan, execution_steps
// fetch, and Phase 5 cleanup-pass fetches. ARCHIVE_POSTGRES_READER_HOST is
// required — startup fails if unset (config.ts enforces this).
export const archivalDbReader: Knex = knex({
  client: 'pg',
  connection: {
    host: archivalConfig.postgresReaderHost,
    port: archivalConfig.postgresPort,
    user: archivalConfig.postgresUsername,
    password: archivalConfig.postgresPassword,
    database: archivalConfig.postgresDatabase,
    ssl: archivalConfig.postgresEnableSsl
      ? { rejectUnauthorized: false }
      : false,
  } satisfies pg.ClientConfig,
  pool: { min: 0, max: 14 },
  compileSqlOnError: false,
})

/**
 * Rewrites a failed query's PostgreSQL error to hold only the operation, SQLSTATE and schema identifiers.
 *
 * IMPORTANT: PostgreSQL echoes the rejected value in its message and detail, such as an invalid UUID.
 */
const redactDatabaseError = (
  err: unknown,
  query: { method?: string; sql?: string },
): void => {
  if (!(err instanceof pg.DatabaseError)) {
    return
  }

  const identifiers = {
    routine: err.routine,
    table: err.table,
    // Some errors, such as an invalid timestamp or a denied read, name no table, so the statement's own target tells queries apart.
    target: err.table ? undefined : statementTarget(query.sql),
    column: err.column,
    constraint: err.constraint,
  }

  const context = Object.entries(identifiers)
    .filter(([, value]) => value)
    .map(([key, value]) => `${key}=${value}`)
    .join(' ')

  err.message = `PostgreSQL ${query.method ?? 'query'} failed with SQLSTATE ${err.code}${context ? ` (${context})` : ''}`
  err.stack = `${err.name}: ${err.message}`
  err.detail = undefined
  err.hint = undefined
  err.where = undefined
  err.internalQuery = undefined
}

const WRITE_TARGET =
  /^\s*(?:insert\s+into|update|delete\s+from)\s+"?([\w.]+)"?/iu
// IMPORTANT: only a quoted name counts, since raw fragments such as `extract(epoch from created_at)` also contain `from`.
// A join reports its first table, which may not be the one that failed.
const READ_TARGET = /^\s*select\b[\s\S]*?\bfrom\s+"([\w.]+)"/iu

const statementTarget = (sql: string | undefined): string | undefined =>
  (sql?.match(WRITE_TARGET) ?? sql?.match(READ_TARGET))?.[1]

// knex emits this before it rejects the query, so the rewrite reaches every caller.
archivalDb.on('query-error', redactDatabaseError)

archivalDbReader.on('query-error', redactDatabaseError)
