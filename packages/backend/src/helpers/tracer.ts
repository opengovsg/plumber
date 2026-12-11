import tracer from 'dd-trace'

import appEnvConfig from '@/config/app/load-app-env'

import logger from './logger'

tracer.init({
  logInjection: true,
  service: 'plumber',
  logger,
  env: appEnvConfig.appEnv,
  // Event loop delay and heap per process show memory and latency trends before an OOM.
  runtimeMetrics: true,
})

export default tracer
