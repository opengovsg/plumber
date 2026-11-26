import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  knex.schema.table('executions', (table) => {
    table.string('internal_id')
  })

export const down = async (knex: Knex): Promise<void> =>
  knex.schema.table('executions', (table) => {
    table.dropColumn('internal_id')
  })
