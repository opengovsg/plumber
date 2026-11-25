import type { IApp } from '@plumber/types'
import { Router } from 'express'
import { pick } from 'lodash'

import { ACTION_APPS_RANKING, TRIGGER_APPS_RANKING } from '@/apps/app-rankings'
import { forwardAsyncErrors } from '@/helpers/forward-async-errors'
import App from '@/models/app'

// Fields returned to the frontend — update this to add/remove fields
const APP_RESPONSE_FIELDS = [
  'name',
  'key',
  'iconUrl',
  'docUrl',
  'authDocUrl',
  'primaryColor',
  'connectionCount',
  'description',
  'isNewApp',
  'category',
  'setupMessage',
  'demoVideoDetails',
  'auth',
  'triggers',
  'actions',
] as const satisfies readonly (keyof IApp)[]

type AppResponse = Pick<
  IApp,
  (typeof APP_RESPONSE_FIELDS)[number] | 'actionRank'
>

const router: Router = Router()

function sortApps(apps: IApp[]): IApp[] {
  return apps.sort((a, b) => {
    const firstPriority = a.triggers
      ? TRIGGER_APPS_RANKING.findIndex((app) => app === a.key)
      : ACTION_APPS_RANKING.findIndex((app) => app === a.key)

    const secondPriority = b.triggers
      ? TRIGGER_APPS_RANKING.findIndex((app) => app === b.key)
      : ACTION_APPS_RANKING.findIndex((app) => app === b.key)

    return firstPriority - secondPriority
  })
}

// The list follows the trigger ranking for apps with triggers, so the action
// picker needs each app's action rank to order itself.
export function toAppResponse(app: IApp): AppResponse {
  const rankIndex = ACTION_APPS_RANKING.indexOf(app.key)

  return {
    ...pick(app, APP_RESPONSE_FIELDS),
    // Unranked apps sort last in the picker instead of first.
    actionRank: rankIndex === -1 ? undefined : rankIndex,
  }
}

let cachedAppsResponse: AppResponse[] | null = null

async function getAppsResponse(): Promise<AppResponse[]> {
  if (cachedAppsResponse) {
    return cachedAppsResponse
  }

  const apps = await App.findAll()
  cachedAppsResponse = sortApps(apps).map(toAppResponse)

  return cachedAppsResponse
}

/**
 * GET /api/apps
 *
 * Returns list of available apps with their triggers and actions.
 * This endpoint is cached in-memory since apps data is static at runtime.
 */
router.get(
  '/',
  forwardAsyncErrors(async (_req, res) => {
    const data = await getAppsResponse()
    res.json({ data })
  }),
)

export default router
