import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.table('flows', (table) => {
    table.timestamp('published_at').nullable()
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('flows', (table) => {
    table.dropColumn('published_at')
  })
