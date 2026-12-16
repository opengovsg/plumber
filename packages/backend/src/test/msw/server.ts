import { setupServer } from 'msw/node'

import { errorOnUnhandledInternetRequest } from './unhandled-frame'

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
    onUnhandledFrame: (unhandled) => errorOnUnhandledInternetRequest(unhandled),
  })
}
