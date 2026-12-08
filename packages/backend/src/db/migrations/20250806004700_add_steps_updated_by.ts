import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.table('steps', (table) => {
    table.uuid('updated_by').references('id').inTable('users').nullable()
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('steps', (table) => {
    table.dropColumn('updated_by')
  })
