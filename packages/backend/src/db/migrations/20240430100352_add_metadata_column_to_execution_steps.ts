import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.table('execution_steps', (table) => {
    table.jsonb('metadata').notNullable().defaultTo('{}')
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('execution_steps', (table) => {
    table.dropColumn('metadata')
  })
