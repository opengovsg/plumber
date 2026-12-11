import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> => {
  await knex.schema.createTable('flow_connections', (table) => {
    table.uuid('flow_id').references('id').inTable('flows').notNullable()
    // NOTE: this connection_id refers to either:
    // - the connection id of a connection in the connections table; OR
    // - the id of a Tile
    table.uuid('connection_id').notNullable()
    // NOTE: addedBy is the user id of the user who added the connection to the flow
    table.uuid('added_by').references('id').inTable('users').notNullable()
    table.string('connection_type').notNullable()
    table.timestamps(true, true)
    table.timestamp('deleted_at').nullable()
    table.jsonb('metadata').notNullable().defaultTo('{}')

    // use the primary key constraint to avoid duplicates
    table.primary(['flow_id', 'connection_id'])
  })
}

export const down = async (knex: Knex): Promise<void> => {
  await knex.schema.dropTable('flow_connections')
}
