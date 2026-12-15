import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('table_collaborators', (table) => {
    table.primary(['user_id', 'table_id'])
  })
}

export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.alterTable('table_collaborators', (table) => {
    table.dropPrimary()
  })
}
