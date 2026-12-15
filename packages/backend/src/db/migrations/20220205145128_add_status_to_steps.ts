import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.table('steps', (table) => {
    table.string('status').notNullable().defaultTo('incomplete')
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('steps', (table) => {
    table.dropColumn('status')
  })
