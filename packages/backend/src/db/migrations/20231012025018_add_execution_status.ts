import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.table('executions', (table) => {
    table.string('status').nullable()
  })
}

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('executions', (table) => {
    table.dropColumn('status')
  })
