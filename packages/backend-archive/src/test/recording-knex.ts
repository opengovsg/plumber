import { knex } from 'knex'
import type { Knex } from 'knex'
import type { QueryConfig, QueryResult, QueryResultRow } from 'pg'

export interface RecordedQuery {
  sql: string
  // `sql` without identifier quotes or repeated whitespace, so assertions ignore Knex's formatting.
  statement: string
  bindings: readonly Knex.Value[]
}

export interface RecordedQueryResult {
  rows?: QueryResultRow[]
  rowCount?: number
}

/**
 * Answers one compiled query. Throwing fails the query.
 */
export type KnexAnswer = (query: RecordedQuery) => RecordedQueryResult

export interface RecordingKnex {
  db: Knex
  queries: RecordedQuery[]
}

const SQL_COMMAND = /^\s*(?<command>\w+)/u
const IDENTIFIER_QUOTE = /"/gu
const WHITESPACE = /\s+/gu

const statementOf = (sql: string): string =>
  sql.replaceAll(IDENTIFIER_QUOTE, '').replaceAll(WHITESPACE, ' ').trim()

const commandOf = (sql: string): string =>
  SQL_COMMAND.exec(sql)?.groups?.command?.toUpperCase() ?? ''

const answerQuery = (query: RecordedQuery, answer: KnexAnswer): QueryResult => {
  const { rows = [], rowCount = rows.length } = answer(query)

  return { command: commandOf(query.sql), rowCount, oid: 0, fields: [], rows }
}

/**
 * Makes an existing pg Knex record each compiled query and answer it with `answer`, without a database.
 *
 * It fakes the pg connection rather than the query builder, so the code under test runs real Knex and real SQL compilation.
 */
export const recordQueries = (
  db: Knex,
  answer: KnexAnswer = () => ({}),
): RecordedQuery[] => {
  const queries: RecordedQuery[] = []

  const connection = {
    query: (
      config: QueryConfig,
      respond: (error: Error | null, result?: QueryResult) => void,
    ) => {
      const query = {
        sql: config.text,
        statement: statementOf(config.text),
        bindings: config.values ?? [],
      }

      queries.push(query)

      let result: QueryResult

      try {
        result = answerQuery(query, answer)
      } catch (error) {
        respond(error instanceof Error ? error : new Error(String(error)))

        return
      }

      respond(null, result)
    },
  }

  // IMPORTANT: Knex types `client` as `any`. Its pg dialect only calls `connection.query(config, callback)` on what these return.
  const client: Knex.Client = db.client
  client.acquireConnection = () => Promise.resolve(connection)
  client.releaseConnection = () => Promise.resolve()

  return queries
}

/**
 * Builds a real pg Knex that records each compiled query and answers it with `answer`.
 */
export const recordingKnex = (answer?: KnexAnswer): RecordingKnex => {
  const db = knex({ client: 'pg' })

  return { db, queries: recordQueries(db, answer) }
}
