import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.alterTable('steps', (table) => {
    table.jsonb('parameters').defaultTo('{}').alter()
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.alterTable('steps', (table) => {
    table.text('parameters').alter()
  })
