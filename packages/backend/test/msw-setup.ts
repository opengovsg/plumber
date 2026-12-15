import { afterEach } from 'vitest'

import { server, startMockServer } from '../src/test/msw/server'

// IMPORTANT: This runs before each test file's imports, so modules that capture `fetch` at load time get the intercepted one.
startMockServer()

afterEach(() => {
  server.resetHandlers()
})
