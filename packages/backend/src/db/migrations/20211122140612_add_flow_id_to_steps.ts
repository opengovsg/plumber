import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.table('steps', (table) => {
    table.uuid('flow_id').references('id').inTable('flows')
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('steps', (table) => {
    table.dropColumn('flow_id')
  })
