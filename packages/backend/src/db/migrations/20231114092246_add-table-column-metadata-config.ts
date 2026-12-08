import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.table('table_column_metadata', (table) => {
    table.jsonb('config').defaultTo('{}').notNullable()
    table.integer('position').defaultTo(0).notNullable()
  })
}

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('table_column_metadata', (table) => {
    table.dropUnique(['table_id', 'position'])
  })
