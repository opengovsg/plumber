import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.table('connections', (table) => {
    table.boolean('draft').defaultTo(true)
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('connections', (table) => {
    table.dropColumn('draft')
  })
