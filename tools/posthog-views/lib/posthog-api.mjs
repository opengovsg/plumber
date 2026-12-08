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

export const buildApi = ({ host, projectId, apiKey, fetchImpl = fetch }) => {
  const base = `${host}/api/environments/${projectId}/warehouse_saved_queries/`

  const request = async (method, url, body) => {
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

  const listViews = async (search) => {
    const views = []
    let url = `${base}?${new URLSearchParams({ search })}`

    while (url) {
      const page = pageSchema.parse(await request('GET', url))
      views.push(...page.results)
      url = page.next ?? null
    }

    return views
  }

  return {
    listViews,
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
