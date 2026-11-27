import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.table('flows', (table) => {
    table.boolean('active').defaultTo(false)
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('flows', (table) => {
    table.dropColumn('active')
  })
