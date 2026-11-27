import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.table('execution_steps', (table) => {
    table.string('app_key')
    table.string('job_id')
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('execution_steps', (table) => {
    table.dropColumns('app_key', 'job_id')
  })
