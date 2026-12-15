import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.table('table_metadata', (table) => {
    table.string('view_only_key').nullable()
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('table_metadata', (table) => {
    table.dropColumn('view_only_key')
  })
