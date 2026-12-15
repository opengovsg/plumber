import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> => {
  // Add index for step_id in execution_steps table
  await knex.schema.table('execution_steps', (table) => {
    table.index('step_id')
  })
}

export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.table('execution_steps', (table) => {
    table.dropIndex('step_id')
  })
}
