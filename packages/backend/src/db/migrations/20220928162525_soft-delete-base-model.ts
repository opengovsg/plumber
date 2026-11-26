import type { Knex } from 'knex'

const addDeletedColumn = async (knex: Knex, tableName: string) =>
  await knex.schema.table(tableName, (table) => {
    table.timestamp('deleted_at').nullable()
  })

const dropDeletedColumn = async (knex: Knex, tableName: string) =>
  await knex.schema.table(tableName, (table) => {
    table.dropColumn('deleted_at')
  })

export const up = async (knex: Knex): Promise<void> => {
  await addDeletedColumn(knex, 'steps')
  await addDeletedColumn(knex, 'flows')
  await addDeletedColumn(knex, 'executions')
  await addDeletedColumn(knex, 'execution_steps')
  await addDeletedColumn(knex, 'users')
  await addDeletedColumn(knex, 'connections')
}

export const down = async (knex: Knex): Promise<void> => {
  await dropDeletedColumn(knex, 'steps')
  await dropDeletedColumn(knex, 'flows')
  await dropDeletedColumn(knex, 'executions')
  await dropDeletedColumn(knex, 'execution_steps')
  await dropDeletedColumn(knex, 'users')
  await dropDeletedColumn(knex, 'connections')
}
