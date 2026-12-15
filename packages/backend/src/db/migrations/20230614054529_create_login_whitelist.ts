import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.createTable('login_whitelist', (table) => {
    table.string('value').primary().notNullable()
    table.string('type').notNullable()
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.dropTable('login_whitelist')
