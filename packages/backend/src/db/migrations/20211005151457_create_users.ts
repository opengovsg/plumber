import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.createTable('users', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'))
    table.string('email').unique().notNullable()
    table.string('password').notNullable()

    table.timestamps(true, true)
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.dropTable('users')
