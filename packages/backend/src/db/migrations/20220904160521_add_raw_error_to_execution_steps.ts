import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.table('execution_steps', (table) => {
    table.jsonb('error_details')
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('execution_steps', (table) => {
    table.dropColumn('error_details')
  })
