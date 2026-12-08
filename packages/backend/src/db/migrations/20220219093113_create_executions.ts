import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.createTable('executions', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'))
    table.uuid('flow_id').references('id').inTable('flows')
    table.boolean('test_run').notNullable().defaultTo(false)

    table.timestamps(true, true)
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.dropTable('executions')
