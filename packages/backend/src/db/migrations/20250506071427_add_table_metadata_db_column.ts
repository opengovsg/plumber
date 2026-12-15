import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.table('table_metadata', (table) => {
    table.string('db').defaultTo('ddb').notNullable()
  })
}

export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.table('table_metadata', (table) => {
    table.dropColumn('db')
  })
}
