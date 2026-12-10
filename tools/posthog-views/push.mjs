import { parsePushArgs } from './lib/args.mjs'
import { loadCatalog, planCatalog, selectCatalog } from './lib/catalog.mjs'
import { loadViews, selectViews } from './lib/manifest.mjs'
import { planViews } from './lib/plan.mjs'
import { buildApi } from './lib/posthog-api.mjs'

const USAGE = `Usage: pnpm run views:push [--apply] [--only <view>]
  Without --apply, prints what would change and writes nothing.
  Needs POSTHOG_PERSONAL_API_KEY with the warehouse view and event definition read and write scopes.`

// Project 604173 holds every Plumber environment's events, so there is no staging project to push to.
const DEFAULT_HOST = 'https://us.posthog.com'
const DEFAULT_PROJECT_ID = '604173'

const print = (line) => process.stdout.write(`${line}\n`)

const printStep = (kind, label, message) =>
  print(`${kind.padEnd(11)} ${label}${message ? `: ${message}` : ''}`)

async function applyViewSteps(api, steps) {
  for (const step of steps) {
    const { view } = step
    if (step.kind === 'create') {
      const created = await api.createView(view)
      if (view.syncFrequency) {
        await api.materializeView(created.id, view.syncFrequency)
      }
    } else if (step.kind === 'update') {
      await api.updateView(step.id, view, step.historyId)
    } else if (step.kind === 'materialize') {
      await api.materializeView(step.id, view.syncFrequency)
    } else if (step.kind === 'reschedule') {
      await api.rescheduleView(step.id, view.syncFrequency)
    }
  }
}

async function readCatalogState(api, catalog) {
  const viewIds = new Map(
    (await api.listViews('plumber_')).map((view) => [view.name, view.id]),
  )
  const columnNotes = new Map()
  for (const viewName of Object.keys(catalog.columns)) {
    const viewId = viewIds.get(viewName)
    if (viewId) {
      columnNotes.set(viewName, await api.readColumnNotes(viewId))
    }
  }
  return {
    viewIds,
    columnNotes,
    joins: await api.listViewLinks(),
    events: await api.readEventDefinitions(Object.keys(catalog.events)),
  }
}

async function applyCatalogSteps(api, steps) {
  for (const step of steps) {
    if (step.kind === 'join') {
      await api.createViewLink(step.join)
    } else if (step.kind === 'rejoin') {
      await api.updateViewLink(step.id, step.join)
    } else if (step.kind === 'annotate') {
      if (!step.viewId) {
        throw new Error(
          `${step.viewName} is not in PostHog, so ${step.label} has nowhere to go`,
        )
      }
      await api.writeColumnNote(step.viewId, step.column, step.description)
    } else if (step.kind === 'describe') {
      await api.describeEvent(step.id, step.description)
    }
  }
}

async function main() {
  const values = parsePushArgs(process.argv.slice(2))
  const apiKey = process.env.POSTHOG_PERSONAL_API_KEY
  if (!apiKey) {
    throw new Error(USAGE)
  }

  const allViews = await loadViews(import.meta.dirname)
  const desired = selectViews(allViews, values.only)
  const catalog = selectCatalog(
    await loadCatalog(
      import.meta.dirname,
      allViews.map((view) => view.name),
    ),
    values.only,
  )

  const api = buildApi({
    host: process.env.POSTHOG_HOST ?? DEFAULT_HOST,
    projectId: process.env.POSTHOG_PROJECT_ID ?? DEFAULT_PROJECT_ID,
    apiKey,
  })

  const viewSteps = planViews(
    desired,
    await api.readViews(desired.map((view) => view.name)),
  )
  for (const step of viewSteps) {
    printStep(step.kind, step.view.name, step.message)
  }
  if (values.apply) {
    await applyViewSteps(api, viewSteps)
  }

  // Read after the views are written, so a new view's column notes have its id.
  const catalogSteps = planCatalog(
    catalog,
    await readCatalogState(api, catalog),
  )
  for (const step of catalogSteps) {
    printStep(
      step.kind,
      step.label,
      step.kind === 'annotate' && !step.viewId
        ? 'after its view is created'
        : step.message,
    )
  }

  const changes = [...viewSteps, ...catalogSteps].filter(
    (step) => step.kind !== 'warn',
  )
  if (changes.length === 0) {
    print('PostHog already matches the repo.')
    return
  }
  if (!values.apply) {
    print('Dry run. Re-run with --apply to write.')
    return
  }
  await applyCatalogSteps(api, catalogSteps)
  print(`Applied ${changes.length} changes.`)
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
