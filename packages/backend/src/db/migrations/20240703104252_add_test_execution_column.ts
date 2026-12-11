import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.table('flows', (table) => {
    table
      .uuid('test_execution_id')
      .nullable()
      .references('id')
      .inTable('executions')
  })
}

export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.table('flows', (table) => {
    table.dropColumn('test_execution_id')
  })
}
