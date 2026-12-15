import { setupServer } from 'msw/node'
import { z } from 'zod'

// Postgres, Redis, LocalStack and the Datadog agent run locally. Only internet calls need handlers.
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])

const httpFrameSchema = z.object({ request: z.instanceof(Request) })

export const server = setupServer()

let started = false

/**
 * Starts the shared MSW server once per worker.
 *
 * IMPORTANT: Shared-graph test files reuse modules that captured the patched `fetch`, so the server must stay up between files.
 */
export const startMockServer = () => {
  if (started) {
    return
  }

  started = true
  server.listen({
    onUnhandledFrame: ({ frame, defaults }) => {
      const parsed = httpFrameSchema.safeParse(frame.data)

      if (
        parsed.success &&
        LOCAL_HOSTS.has(new URL(parsed.data.request.url).hostname)
      ) {
        return
      }

      defaults.error()
    },
  })
}
