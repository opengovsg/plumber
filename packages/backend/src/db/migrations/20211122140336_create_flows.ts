import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.createTable('flows', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'))
    table.string('name')
    table.uuid('user_id').references('id').inTable('users')

    table.timestamps(true, true)
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.dropTable('flows')
