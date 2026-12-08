import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.alterTable('steps', (table) => {
    table.string('key').nullable().alter()
    table.string('app_key').nullable().alter()
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.alterTable('steps', (table) => {
    table.string('key').notNullable().alter()
    table.string('app_key').notNullable().alter()
  })
