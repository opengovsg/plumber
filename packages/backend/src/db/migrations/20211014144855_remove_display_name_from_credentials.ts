import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.table('credentials', (table) => {
    table.dropColumn('display_name')
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('credentials', (table) => {
    table.string('display_name')
  })
