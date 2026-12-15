import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.createTable('flow_transfers', (table) => {
    table.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'))
    table.uuid('flow_id').references('id').inTable('flows').notNullable()
    table.uuid('old_owner_id').references('id').inTable('users').notNullable()
    table.uuid('new_owner_id').references('id').inTable('users').notNullable()
    table.string('status').notNullable()
    table.timestamps(true, true)
    table.timestamp('deleted_at').nullable()
  })
  await knex.raw(
    `CREATE UNIQUE INDEX flow_transfers_pending_unique ON flow_transfers (flow_id, status) WHERE status = 'pending'`,
  )
}

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.dropTable('flow_transfers')
