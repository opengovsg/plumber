import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.table('steps', (table) => {
    table.jsonb('config').notNullable().defaultTo('{}')
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('steps', (table) => {
    table.dropColumn('config')
  })
