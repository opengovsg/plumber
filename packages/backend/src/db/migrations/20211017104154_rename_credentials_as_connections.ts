import type { Knex } from 'knex'

export const up = async (knex: Knex): Promise<void> =>
  await knex.schema.renameTable('credentials', 'connections')

export const down = async (knex: Knex): Promise<void> =>
  await knex.schema.renameTable('connections', 'credentials')
