import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.table('users', (table) => {
    table.timestamp('last_login_at').nullable()
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('users', (table) => {
    table.dropColumn('last_login_at')
  })
