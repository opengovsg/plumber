import { normalizeRemoteSql } from './manifest.mjs'

/**
 * Lists the API calls that make PostHog match the repo, one entry per view that differs.
 *
 * IMPORTANT: it never unmaterializes or deletes. Either drops a stored table that dashboards may read.
 */
export const planViews = (desired, remote) => {
  const remoteByName = new Map(remote.map((view) => [view.name, view]))
  const steps = []

  for (const view of desired) {
    const current = remoteByName.get(view.name)

    if (!current) {
      steps.push({ kind: 'create', view })
      continue
    }

    if (
      normalizeRemoteSql(current.query?.query ?? '') !== view.sql ||
      (current.description ?? '') !== view.description
    ) {
      steps.push({
        kind: 'update',
        view,
        id: current.id,
        historyId: current.latest_history_id,
      })
    }

    if (view.syncFrequency === null) {
      if (current.is_materialized === true) {
        steps.push({
          kind: 'warn',
          view,
          message: 'materialized in PostHog only',
        })
      }
    } else if (current.is_materialized !== true) {
      steps.push({ kind: 'materialize', view, id: current.id })
    } else if (current.sync_frequency !== view.syncFrequency) {
      steps.push({ kind: 'reschedule', view, id: current.id })
    }
  }

  return steps
}

// A plan of only warnings has work left, such as joins waiting for a view, so it must not read as in sync.
export const summarizePlan = (steps, apply) => {
  const changes = steps.filter((step) => step.kind !== 'warn').length

  if (changes === 0) {
    return steps.length === 0
      ? 'PostHog already matches the repo.'
      : 'No changes to apply. See the warnings above.'
  }

  return apply
    ? `Applied ${changes} changes.`
    : 'Dry run. Re-run with --apply to write.'
}
