import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.table('table_column_metadata', (table) => {
    table.index('table_id')
  })
}

export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.table('table_column_metadata', (table) => {
    table.dropIndex('table_id')
  })
}
