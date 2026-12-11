import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  knex.schema.table('flows', (table) => {
    table.jsonb('config').nullable()
  })

export const down = async (knex: Knex): Promise<void> =>
  knex.schema.table('flows', (table) => {
    table.dropColumn('config')
  })
