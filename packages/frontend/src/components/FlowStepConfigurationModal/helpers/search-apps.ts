import type { IAction, IApp } from '@plumber/types'
import fuzzysort from 'fuzzysort'

const SCORE_THRESHOLD = -1000

/**
 * Keeps each app's best score across its name, description and action names.
 *
 * Each action name is scored on its own, because one joined string scores short
 * queries below the threshold.
 */
export const searchApps = (
  query: string,
  apps: IApp[],
  getActions: (app: IApp) => IAction[],
): IApp[] => {
  if (!query) {
    return apps
  }

  return apps
    .map((app) => {
      const targets = [
        app.name,
        app.description ?? '',
        ...getActions(app).map((action) => action.name),
      ]

      const scores = targets
        .map((target) => fuzzysort.single(query, target)?.score)
        .filter(
          (score): score is number =>
            score !== undefined && score >= SCORE_THRESHOLD,
        )

      return { app, score: scores.length > 0 ? Math.max(...scores) : null }
    })
    .filter(
      (result): result is { app: IApp; score: number } => result.score !== null,
    )
    .sort((a, b) => b.score - a.score)
    .map(({ app }) => app)
}
