import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { z } from 'zod'

export const SYNC_FREQUENCIES = [
  '15min',
  '30min',
  '1hour',
  '6hour',
  '12hour',
  '24hour',
  '7day',
  '30day',
]

const manifestSchema = z.object({
  views: z
    .array(
      z.object({
        // The plumber_ prefix keeps our views apart from other teams' tables in the shared project.
        name: z.string().regex(/^plumber_[a-z0-9_]+$/),
        description: z.string().min(1),
        // null leaves the view unmaterialized.
        syncFrequency: z.enum(SYNC_FREQUENCIES).nullable(),
      }),
    )
    .refine(
      (views) => new Set(views.map((view) => view.name)).size === views.length,
      'View names must be unique',
    ),
})

export const parseManifest = (json) => manifestSchema.parse(json).views

// Trailing whitespace would show every view as changed, since PostHog stores the query as sent.
export const normalizeSql = (sql) => sql.trim()

// PostHog saves an edited query with each view it reads renamed to models.<view>, aliased to its old name when unaliased.
export const normalizeRemoteSql = (sql) =>
  normalizeSql(sql)
    .replaceAll(/\bmodels\.(\w+) AS \1\b/g, '$1')
    .replaceAll(/\bmodels\.(\w+)/g, '$1')

export const loadViews = async (dir) => {
  const manifest = parseManifest(
    JSON.parse(await readFile(path.join(dir, 'views.json'), 'utf8')),
  )

  return Promise.all(
    manifest.map(async (view) => ({
      ...view,
      sql: normalizeSql(
        await readFile(path.join(dir, 'views', `${view.name}.sql`), 'utf8'),
      ),
    })),
  )
}

export const selectViews = (views, only) => {
  if (only === undefined) {
    return views
  }

  const selected = views.filter((view) => view.name === only)

  if (selected.length === 0) {
    throw new Error(`No view named ${only} in views.json`)
  }

  return selected
}
