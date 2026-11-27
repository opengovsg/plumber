import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.table('flows', (table) => {
    table.string('remote_webhook_id')
  })

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.table('flows', (table) => {
    table.dropColumn('remote_webhook_id')
  })
