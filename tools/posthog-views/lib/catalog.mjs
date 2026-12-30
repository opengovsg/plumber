import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { z } from 'zod'

// PostHog always has these tables, so a join from one never waits for a view.
const POSTHOG_TABLES = ['events', 'persons']

const catalogSchema = z.object({
  joins: z
    .array(
      z.object({
        source_table_name: z.string().min(1),
        source_table_key: z.string().min(1),
        joining_table_name: z.string().regex(/^plumber_[a-z0-9_]+$/),
        joining_table_key: z.string().min(1),
        field_name: z.string().regex(/^[a-z][a-z0-9_]*$/),
      }),
    )
    .refine(
      (joins) =>
        new Set(joins.map((j) => `${j.source_table_name}.${j.field_name}`))
          .size === joins.length,
      'Each table needs unique join field names',
    ),
  columns: z.record(
    z.string().regex(/^plumber_[a-z0-9_]+$/),
    z.record(z.string().regex(/^[a-z_][a-z0-9_]*$/), z.string().min(1)),
  ),
  events: z.record(z.string().min(1), z.string().min(1)),
})

/**
 * Parses catalog.json and checks that every view it names is in views.json.
 *
 * Without the check, a renamed view would leave its joins and column notes pointing nowhere.
 */
export const parseCatalog = (json, viewNames) => {
  const catalog = catalogSchema.parse(json)
  const known = new Set(viewNames)

  const unknown = [
    ...catalog.joins.flatMap((join) => [
      ...(POSTHOG_TABLES.includes(join.source_table_name)
        ? []
        : [join.source_table_name]),
      join.joining_table_name,
    ]),
    ...Object.keys(catalog.columns),
  ].filter((name) => !known.has(name))

  if (unknown.length > 0) {
    throw new Error(
      `catalog.json names views missing from views.json: ${[...new Set(unknown)].join(', ')}`,
    )
  }

  return catalog
}

export const loadCatalog = async (dir, viewNames) => {
  return parseCatalog(
    JSON.parse(await readFile(path.join(dir, 'catalog.json'), 'utf8')),
    viewNames,
  )
}

// Event descriptions belong to no view, so --only leaves them out.
export const selectCatalog = (catalog, only) => {
  if (only === undefined) {
    return catalog
  }

  return {
    joins: catalog.joins.filter(
      (join) =>
        join.source_table_name === only || join.joining_table_name === only,
    ),
    columns: only in catalog.columns ? { [only]: catalog.columns[only] } : {},
    events: {},
  }
}

const JOIN_KEYS = [
  'source_table_name',
  'source_table_key',
  'joining_table_name',
  'joining_table_key',
]

/**
 * Lists the API calls that make PostHog's joins, column notes and event descriptions match catalog.json.
 *
 * IMPORTANT: it never deletes a join or clears a note. Saved insights may read a join, so remove it in the UI.
 *
 * `remote.viewIds` maps a view name to its PostHog id. `remote.pendingViews` names the views this push creates, which have no id yet.
 */
export const planCatalog = (catalog, remote) => {
  const steps = []

  const willExist = (name) =>
    POSTHOG_TABLES.includes(name) ||
    remote.viewIds.has(name) ||
    remote.pendingViews.has(name)

  const linkByField = new Map(
    remote.joins.map((join) => [
      `${join.source_table_name}.${join.field_name}`,
      join,
    ]),
  )

  for (const join of catalog.joins) {
    const label = `${join.source_table_name}.${join.field_name}`
    const current = linkByField.get(label)

    // PostHog rejects a join to a missing table, which would stop the push part way through.
    const missing = [join.source_table_name, join.joining_table_name].filter(
      (name) => !willExist(name),
    )

    if (missing.length > 0) {
      steps.push({
        kind: 'warn',
        label,
        message: `waits for ${missing.join(' and ')} to be pushed`,
      })
    } else if (!current) {
      steps.push({ kind: 'join', label, join })
    } else if (JOIN_KEYS.some((key) => current[key] !== join[key])) {
      steps.push({ kind: 'rejoin', label, join, id: current.id })
    }
  }

  for (const [viewName, columns] of Object.entries(catalog.columns)) {
    const viewId = remote.viewIds.get(viewName)
    const notes = remote.columnNotes.get(viewName) ?? new Map()

    for (const [column, description] of Object.entries(columns)) {
      if (notes.get(column) !== description) {
        steps.push({
          kind: 'annotate',
          label: `${viewName}.${column}`,
          viewName,
          viewId,
          column,
          description,
        })
      }
    }
  }

  for (const [event, description] of Object.entries(catalog.events)) {
    const current = remote.events.get(event)

    if (!current) {
      steps.push({
        kind: 'warn',
        label: event,
        message: 'PostHog has not seen this event yet',
      })
    } else if ((current.description ?? '') !== description) {
      steps.push({
        kind: 'describe',
        label: event,
        id: current.id,
        description,
      })
    }
  }

  return steps
}
