import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.table('steps', (table) => {
    table.integer('version').notNullable().defaultTo(1)
  })
}

export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.table('steps', (table) => {
    table.dropColumn('version')
  })
}
