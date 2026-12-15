import coreConfig from './core'
import type { CoreConfig } from './core'
import dbConfig from './db'
import type { DbConfig } from './db'
import appEnvConfig from './load-app-env'
import type { AppEnvConfig } from './load-app-env'
import redisConfig from './redis'
import type { RedisConfig } from './redis'

export type AppConfig = AppEnvConfig & CoreConfig & DbConfig & RedisConfig

const appConfig: AppConfig = {
  ...appEnvConfig,
  ...coreConfig,
  ...dbConfig,
  ...redisConfig,
}

export default appConfig
