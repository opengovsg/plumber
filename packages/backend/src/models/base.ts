import addFormats from 'ajv-formats'
import type { ColumnNameMappers, ModelOptions, QueryContext } from 'objection'
import { AjvValidator, Model, snakeCaseMappers } from 'objection'

import ExtendedQueryBuilder from './query-builder'

class Base extends Model {
  createdAt!: Date
  updatedAt!: Date
  deletedAt!: Date | null

  QueryBuilderType!: ExtendedQueryBuilder<this>
  static QueryBuilder = ExtendedQueryBuilder

  static get columnNameMappers(): ColumnNameMappers {
    return snakeCaseMappers()
  }

  static createValidator() {
    return new AjvValidator({
      onCreateAjv: (ajv) => {
        addFormats.default(ajv)
      },
      options: {
        allErrors: true,
        validateSchema: true,
        ownProperties: true,
      },
    })
  }

  async $beforeInsert(queryContext: QueryContext): Promise<void> {
    await super.$beforeInsert(queryContext)

    this.createdAt = new Date()
    this.updatedAt = new Date()
  }

  async $beforeUpdate(
    opts: ModelOptions,
    queryContext: QueryContext,
  ): Promise<void> {
    this.updatedAt = new Date()

    await super.$beforeUpdate(opts, queryContext)
  }
}

export default Base
