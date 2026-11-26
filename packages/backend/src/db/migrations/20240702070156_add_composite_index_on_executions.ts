import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.table('executions', (table) => {
    table.index(['flow_id', 'test_run', 'created_at'])
  })
}

export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.table('executions', (table) => {
    table.dropIndex(['flow_id', 'test_run', 'created_at'])
  })
}
