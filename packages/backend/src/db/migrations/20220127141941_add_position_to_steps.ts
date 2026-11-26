import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  knex.schema.table('steps', (table) => {
    table.integer('position').notNullable()
  })

export const down = async (knex: Knex): Promise<void> =>
  knex.schema.table('steps', (table) => {
    table.dropColumn('position')
  })
