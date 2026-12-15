import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.table('table_collaborators', (table) => {
    table.timestamp('last_accessed_at').notNullable().defaultTo(knex.fn.now())
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('table_collaborators', (table) => {
    table.dropColumn('last_accessed_at')
  })
