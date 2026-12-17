import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.createTable('execution_steps', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'))
    table.uuid('execution_id').references('id').inTable('executions')
    table.uuid('step_id').references('id').inTable('steps')
    table.string('status')
    table.text('data_in')
    table.text('data_out')

    table.timestamps(true, true)
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.dropTable('execution_steps')
