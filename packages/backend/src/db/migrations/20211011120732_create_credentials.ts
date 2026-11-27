import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.createTable('credentials', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'))
    table.string('key').notNullable()
    table.string('display_name').notNullable()
    table.text('data').notNullable()
    table.uuid('user_id').references('id').inTable('users')
    table.boolean('verified').defaultTo(false)

    table.timestamps(true, true)
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.dropTable('credentials')
