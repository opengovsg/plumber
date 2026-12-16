import type { Knex } from 'knex'
import { Model } from 'objection'
import type { QueryConfig, QueryResult, QueryResultRow } from 'pg'

import { client as databaseClient } from '@/config/database'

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
 * Answers one compiled query. Returning undefined fails the query with its SQL, so unexpected queries fail loudly.
 */
export type KnexAnswer = (
  query: RecordedQuery,
) => RecordedQueryResult | undefined

export interface QueryRecording {
  queries: RecordedQuery[]
  restore: () => void
}

const SQL_COMMAND = /^\s*(?<command>\w+)/u
const IDENTIFIER_QUOTE = /"/gu
const WHITESPACE = /\s+/gu

const installedClients = new WeakSet<Knex.Client>()

const MAIN_COMMANDS = new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE'])
const LEADING_WORD = /^\s*(?<word>\w+)/u

// Postgres reports a WITH query's command as its main statement's, and Knex returns rows only for SELECT.
const mainCommandOfWith = (sql: string): string | undefined => {
  let depth = 0

  for (const [index, char] of [...sql].entries()) {
    if (char === '(') {
      depth += 1
    } else if (char === ')') {
      depth -= 1

      const next = LEADING_WORD.exec(sql.slice(index + 1))?.groups?.word
      const command = next?.toUpperCase()

      if (depth === 0 && command !== undefined && MAIN_COMMANDS.has(command)) {
        return command
      }
    }
  }

  return undefined
}

const commandOf = (sql: string): string => {
  const command = SQL_COMMAND.exec(sql)?.groups?.command?.toUpperCase() ?? ''

  return command === 'WITH' ? (mainCommandOfWith(sql) ?? command) : command
}

const statementOf = (sql: string): string =>
  sql.replaceAll(IDENTIFIER_QUOTE, '').replaceAll(WHITESPACE, ' ').trim()

const answerQuery = (query: RecordedQuery, answer: KnexAnswer): QueryResult => {
  const result = answer(query)

  if (!result) {
    throw new Error(`recordQueries has no answer for: ${query.sql}`)
  }

  const { rows = [], rowCount = rows.length } = result

  return { command: commandOf(query.sql), rowCount, oid: 0, fields: [], rows }
}

/**
 * Makes a pg Knex record each compiled query and answer it with `answer`, until `restore()`.
 *
 * Fakes the pg connection, so real Objection queries, mappers and model instances run in unit tests without a database.
 */
export const recordQueries = (db: Knex, answer: KnexAnswer): QueryRecording => {
  // IMPORTANT: Knex types `client` as `any`. Its pg dialect only calls `connection.query(config, callback)` on what acquireConnection returns.
  const client: Knex.Client = db.client

  if (installedClients.has(client)) {
    throw new Error(
      'recordQueries is already installed on this Knex. Call restore() first.',
    )
  }

  const queries: RecordedQuery[] = []
  const { acquireConnection, releaseConnection } = client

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

  client.acquireConnection = () => Promise.resolve(connection)
  client.releaseConnection = () => Promise.resolve()
  installedClients.add(client)

  return {
    queries,
    restore: () => {
      client.acquireConnection = acquireConnection
      client.releaseConnection = releaseConnection
      installedClients.delete(client)
    },
  }
}

/**
 * Binds Objection models to the backend's Knex and records their queries, until `restore()`.
 *
 * Unit tests do not load @/config/orm, so `restore()` also puts back the previous binding.
 */
export const recordModelQueries = (answer: KnexAnswer): QueryRecording => {
  const recording = recordQueries(databaseClient, answer)
  const previousKnex = Model.knex()
  Model.knex(databaseClient)

  return {
    queries: recording.queries,
    restore: () => {
      Model.knex(previousKnex)
      recording.restore()
    },
  }
}
