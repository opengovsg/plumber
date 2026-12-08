import type { IAction, IApp, ITrigger } from '@plumber/types'
import { memoize } from 'lodash'

import apps from '@/apps'
import appInfoConverter from '@/helpers/app-info-converter'
import getApp from '@/helpers/get-app'
import logger from '@/helpers/logger'

class App {
  static list = Object.keys(apps)

  static async findAll(name?: string, stripFuncs = true): Promise<IApp[]> {
    if (!name) {
      return await Promise.all(
        this.list.map(
          async (name) => await this.findOneByName(name, stripFuncs),
        ),
      )
    }

    return await Promise.all(
      this.list
        .filter((app) => app.includes(name.toLowerCase()))
        .map((name) => this.findOneByName(name, stripFuncs)),
    )
  }

  static async findOneByName(name: string, stripFuncs = false): Promise<IApp> {
    const rawAppData = await getApp(name.toLocaleLowerCase(), stripFuncs)

    return appInfoConverter(rawAppData)
  }

  static async findOneByKey(key: string, stripFuncs = false): Promise<IApp> {
    const rawAppData = await getApp(key, stripFuncs)

    return appInfoConverter(rawAppData)
  }

  static async findTriggerOrActionByKey(
    appKey: string,
    key: string,
  ): Promise<ITrigger | IAction | null> {
    try {
      const app = await this.findOneByKey(appKey)

      return (
        app.triggers?.find((trigger) => trigger.key === key) ||
        app.actions?.find((action) => action.key === key) ||
        null
      )
    } catch {
      logger.error({
        event: 'findTriggerOrActionByKey',
        message: 'No such trigger or action',
        appKey,
        key,
      })

      return null
    }
  }

  static getAllAppsWithFunctions = memoize(
    async () => await this.findAll(undefined, false),
  )

  static getAllAppsWithConnections = memoize(async () => {
    const allApps = await this.findAll(undefined, false)

    return allApps.filter((app) => app.auth)
  })
}

export default App
