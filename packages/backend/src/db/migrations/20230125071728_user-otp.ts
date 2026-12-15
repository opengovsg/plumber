import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.table('users', (table) => {
    table.dropColumn('password')
    table.string('otp_hash')
    table.integer('otp_attempts').notNullable().defaultTo(0)
    table.timestamp('otp_sent_at')
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('users', (table) => {
    table.string('password').notNullable().defaultTo('to_set')
    table.dropColumns('otp_hash', 'otp_attempts', 'otp_sent_at')
  })
