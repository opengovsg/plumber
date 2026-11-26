// dd-trace must load before winston to inject trace IDs and dd.service into logs.
import '@/helpers/tracer'
import '@/instrumentation'
import '@/config/app-env-vars'
import type { Server } from 'node:http'

import app from '@/app'
import appConfig from '@/config/app'
import { registerGracefulShutdown } from '@/helpers/graceful-shutdown'
import { initializeGraphqlInstance } from '@/helpers/graphql-instance'
import { logUnhandledRejection } from '@/helpers/log-unhandled-rejection'
import logger from '@/helpers/logger'

const { port } = appConfig

const ALB_IDLE_TIMEOUT_SECONDS = 60

process.on('unhandledRejection', logUnhandledRejection)

const bootstrap = async (): Promise<void> => {
  try {
    await initializeGraphqlInstance()
  } catch (error) {
    // Exit before listening so ECS replaces the task instead of routing traffic to it.
    logger.error('Failed to initialize GraphQL instance', {
      event: 'graphql-instance-initialize-error',
      error: error instanceof Error ? error.message : String(error),
    })
    process.exit(1)
  }

  const server: Server = app.listen(port, () => {
    logger.info(`Server is listening on ${port}`)
  })

  registerGracefulShutdown(
    ['SIGTERM', 'SIGINT'],
    [
      () =>
        new Promise<void>((resolve) => {
          server.close(() => resolve())
        }),
    ],
  )

  // As per AWS guidelines, we should set the server timeout to be longer than ALB idle timeout
  // https://repost.aws/knowledge-center/elb-alb-troubleshoot-502-errors
  server.keepAliveTimeout = (ALB_IDLE_TIMEOUT_SECONDS + 1) * 1000
  server.headersTimeout = (ALB_IDLE_TIMEOUT_SECONDS + 2) * 1000
}

void bootstrap()
