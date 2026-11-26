import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.table('flows', (table) => {
    table.integer('archived_execution_count').notNullable().defaultTo(0)
  })
}

export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.table('flows', (table) => {
    table.dropColumn('archived_execution_count')
  })
}
