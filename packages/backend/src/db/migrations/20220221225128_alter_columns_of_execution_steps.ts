import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.alterTable('execution_steps', (table) => {
    table.jsonb('data_in').alter()
    table.jsonb('data_out').alter()
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.alterTable('execution_steps', (table) => {
    table.text('data_in').alter()
    table.text('data_out').alter()
  })
