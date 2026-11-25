import { client } from '@/config/database'

export interface PlanNode {
  'Node Type': string
  'Relation Name'?: string
  'Index Name'?: string
  'Index Cond'?: string
  'Scan Direction'?: string
  Plans?: PlanNode[]
}

/**
 * Runs `query` once, then returns Postgres's plan for the single SQL statement it sent.
 *
 * IMPORTANT: `settings` (e.g. `enable_seqscan = off`) apply only to the EXPLAIN, not to `query`.
 */
export async function explainQuery(
  query: () => Promise<unknown>,
  settings: string[],
): Promise<PlanNode> {
  const statements: { sql: string; bindings: readonly unknown[] }[] = []

  const recordStatement = (statement: (typeof statements)[number]) => {
    statements.push(statement)
  }

  client.on('query', recordStatement)

  try {
    await query()
  } finally {
    client.off('query', recordStatement)
  }

  if (statements.length !== 1) {
    throw new Error(`Expected 1 SQL statement, saw ${statements.length}`)
  }

  return client.transaction(async (trx) => {
    for (const setting of settings) {
      await trx.raw(`SET LOCAL ${setting}`)
    }

    const result = await trx.raw<{
      rows: { 'QUERY PLAN': [{ Plan: PlanNode }] }[]
    }>(
      // knex.raw binds `?` placeholders, but the query event reports pg's `$n`.
      `EXPLAIN (FORMAT JSON) ${statements[0].sql.replaceAll(/\$\d+/g, '?')}`,
      statements[0].bindings,
    )

    return result.rows[0]['QUERY PLAN'][0].Plan
  })
}

// Follows outer children down to the scan that drives the plan.
export function pathToFirstScan(node: PlanNode): PlanNode[] {
  return node['Relation Name'] || !node.Plans?.length
    ? [node]
    : [node, ...pathToFirstScan(node.Plans[0])]
}

export function indexNames(node: PlanNode): string[] {
  return [
    ...(node['Index Name'] ? [node['Index Name']] : []),
    ...(node.Plans ?? []).flatMap(indexNames),
  ]
}
