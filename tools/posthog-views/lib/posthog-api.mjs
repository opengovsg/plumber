import { z } from 'zod'

const remoteViewSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullish(),
  query: z.object({ query: z.string() }).nullish(),
  sync_frequency: z.string().nullish(),
  is_materialized: z.boolean().nullish(),
})

const pageSchema = z.object({
  results: z.array(remoteViewSchema),
  next: z.string().nullish(),
})

// Only the detail response carries the SQL and the history id that PostHog checks a query edit against.
const viewDetailSchema = remoteViewSchema.extend({
  latest_history_id: z.union([z.string(), z.number()]).nullish(),
})

const errorSchema = z.object({ detail: z.string() }).partial()

const viewLinkSchema = z.object({
  id: z.string(),
  source_table_name: z.string(),
  source_table_key: z.string(),
  joining_table_name: z.string(),
  joining_table_key: z.string(),
  field_name: z.string(),
  deleted: z.boolean().nullish(),
})

const columnNoteSchema = z.object({
  column_name: z.string(),
  description: z.string(),
})

const eventDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().nullish(),
})

const listSchema = (item) =>
  z.object({ results: z.array(item), next: z.string().nullish() })

export function buildApi({ host, projectId, apiKey, fetchImpl = fetch }) {
  const base = `${host}/api/environments/${projectId}/warehouse_saved_queries/`
  const projectBase = `${host}/api/projects/${projectId}`

  async function request(method, url, body) {
    const response = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const json = await response.json().catch(() => ({}))
    if (!response.ok) {
      // Only the status and PostHog's detail, so the request headers never reach a log.
      const { detail } = errorSchema.safeParse(json).data ?? {}
      throw new Error(
        `PostHog ${method} ${new URL(url).pathname} failed with ${response.status}${detail ? `: ${detail}` : ''}`,
      )
    }
    return json
  }

  async function listViews(search) {
    const views = []
    let url = `${base}?${new URLSearchParams({ search })}`
    while (url) {
      const page = pageSchema.parse(await request('GET', url))
      views.push(...page.results)
      url = page.next ?? null
    }
    return views
  }

  async function listAll(url, schema) {
    const items = []
    let next = url
    while (next) {
      const page = listSchema(schema).parse(await request('GET', next))
      items.push(...page.results)
      next = page.next ?? null
    }
    return items
  }

  return {
    listViews,
    async listViewLinks() {
      const links = await listAll(
        `${projectBase}/warehouse_view_link/`,
        viewLinkSchema,
      )
      return links.filter((link) => link.deleted !== true)
    },
    async createViewLink(join) {
      await request('POST', `${projectBase}/warehouse_view_link/`, join)
    },
    async updateViewLink(id, join) {
      await request('PATCH', `${projectBase}/warehouse_view_link/${id}/`, join)
    },
    // Returns a map of column name to description. The empty column name is the view's own description.
    async readColumnNotes(viewId) {
      const notes = await listAll(
        `${projectBase}/saved_query_column_annotations/?${new URLSearchParams({ saved_query_id: viewId })}`,
        columnNoteSchema,
      )
      return new Map(notes.map((note) => [note.column_name, note.description]))
    },
    // PostHog upserts on the view and column, so one call both creates and edits.
    async writeColumnNote(viewId, column, description) {
      await request('POST', `${projectBase}/saved_query_column_annotations/`, {
        saved_query: viewId,
        column_name: column,
        description,
      })
    },
    async readEventDefinitions(names) {
      if (names.length === 0) {
        return new Map()
      }
      const definitions = await listAll(
        `${projectBase}/event_definitions/?${new URLSearchParams({ names: names.join(',') })}`,
        eventDefinitionSchema,
      )
      return new Map(
        definitions.map((definition) => [definition.name, definition]),
      )
    },
    async describeEvent(id, description) {
      await request('PATCH', `${projectBase}/event_definitions/${id}/`, {
        description,
      })
    },
    // The list response leaves out each view's SQL, so a plan needs the detail of every view it compares.
    async readViews(names) {
      const wanted = new Set(names)
      const listed = (await listViews('plumber_')).filter((view) =>
        wanted.has(view.name),
      )
      return Promise.all(
        listed.map(async (view) =>
          viewDetailSchema.parse(await request('GET', `${base}${view.id}/`)),
        ),
      )
    },
    async createView({ name, description, sql }) {
      return remoteViewSchema.parse(
        await request('POST', base, {
          name,
          description,
          query: { kind: 'HogQLQuery', query: sql },
        }),
      )
    },
    // PostHog rejects the edit if the view changed after the plan read `historyId`, so a concurrent edit is never overwritten.
    async updateView(id, { description, sql }, historyId) {
      await request('PATCH', `${base}${id}/`, {
        description,
        query: { kind: 'HogQLQuery', query: sql },
        edited_history_id: historyId,
      })
    },
    async materializeView(id, syncFrequency) {
      await request('POST', `${base}${id}/materialize/`, {
        sync_frequency: syncFrequency,
      })
    },
    async rescheduleView(id, syncFrequency) {
      await request('PATCH', `${base}${id}/`, { sync_frequency: syncFrequency })
    },
  }
}
