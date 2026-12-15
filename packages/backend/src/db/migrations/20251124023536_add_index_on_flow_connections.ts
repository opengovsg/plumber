import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.table('flow_connections', (table) => {
    table.index(['connection_id'])
  })
}

export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.table('flow_connections', (table) => {
    table.dropIndex(['connection_id'])
  })
}
