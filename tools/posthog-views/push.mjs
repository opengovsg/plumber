import { parseArgs } from 'node:util'

import { loadViews } from './lib/manifest.mjs'
import { planViews } from './lib/plan.mjs'
import { buildApi } from './lib/posthog-api.mjs'

const USAGE = `Usage: pnpm run views:push [-- --apply] [-- --only <view>]
  Without --apply, prints what would change and writes nothing.
  Needs POSTHOG_PERSONAL_API_KEY with the warehouse view read and write scopes.`

// Project 604173 holds every Plumber environment's events, so there is no staging project to push to.
const DEFAULT_HOST = 'https://us.posthog.com'
const DEFAULT_PROJECT_ID = '604173'

const print = (line) => process.stdout.write(`${line}\n`)

async function main() {
  const { values } = parseArgs({
    options: {
      apply: { type: 'boolean', default: false },
      only: { type: 'string' },
    },
  })
  const apiKey = process.env.POSTHOG_PERSONAL_API_KEY
  if (!apiKey) {
    throw new Error(USAGE)
  }

  const desired = (await loadViews(import.meta.dirname)).filter(
    (view) => !values.only || view.name === values.only,
  )
  if (desired.length === 0) {
    throw new Error(`No view named ${values.only} in views.json`)
  }

  const api = buildApi({
    host: process.env.POSTHOG_HOST ?? DEFAULT_HOST,
    projectId: process.env.POSTHOG_PROJECT_ID ?? DEFAULT_PROJECT_ID,
    apiKey,
  })
  const steps = planViews(desired, await api.listViews('plumber_'))
  if (steps.length === 0) {
    print('PostHog already matches the repo.')
    return
  }
  for (const step of steps) {
    print(
      `${step.kind.padEnd(11)} ${step.view.name}${step.message ? `: ${step.message}` : ''}`,
    )
  }
  if (!values.apply) {
    print('Dry run. Re-run with --apply to write.')
    return
  }

  for (const step of steps) {
    const { view } = step
    if (step.kind === 'create') {
      const created = await api.createView(view)
      if (view.syncFrequency) {
        await api.materializeView(created.id, view.syncFrequency)
      }
    } else if (step.kind === 'update') {
      await api.updateView(step.id, view)
    } else if (step.kind === 'materialize') {
      await api.materializeView(step.id, view.syncFrequency)
    } else if (step.kind === 'reschedule') {
      await api.rescheduleView(step.id, view.syncFrequency)
    }
  }
  print(
    `Applied ${steps.filter((step) => step.kind !== 'warn').length} changes.`,
  )
}

main().catch((error) => {
  console.error(error.message)
  process.exit(1)
})
