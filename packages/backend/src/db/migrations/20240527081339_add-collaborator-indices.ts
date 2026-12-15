import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.table('table_collaborators', (table) => {
    table.index('user_id')
    table.index('table_id')
  })
}

export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.table('table_collaborators', (table) => {
    table.dropIndex('user_id')
    table.dropIndex('table_id')
  })
}
