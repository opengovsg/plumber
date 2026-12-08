/// <reference types="vitest" />

// Configure Vitest (https://vitest.dev/config/)
// This is for tests that require a database connection.

import { globSync, readFileSync } from 'node:fs'
import { cpus } from 'node:os'
import { join, resolve } from 'node:path'

import { config } from 'dotenv'
import { defineConfig } from 'vitest/config'

import { MAX_WORKER_SLOTS } from './test/helpers/integration-constants'

const getPath = (relativePath: string): string =>
  resolve(__dirname, relativePath)

config({
  // .env-example should be in the same directory as our config.
  path: getPath('./.env-example'),
})

// IMPORTANT: Tests stub S3 with MSW, which cannot intercept the SDK's plain-HTTP requests when dd-trace's ESM loader is active, as in CI. An https endpoint goes through the intercepted node:https.
const S3_ENDPOINT = 'https://s3.plumber.test'

const ITEST_INCLUDE = 'src/**/*.itest.{js,ts}'
const TEST_HELPERS = 'src/**/__tests__/**/*.ts'

// With isolate: false, these calls leak module or global state into later
// files, so files that use them get their own graph.
// This is a text heuristic. If leaks still slip through, replace it with an
// explicit list of files allowed to share a graph.
const MODULE_STATE_CALL =
  /\bvi\.(mock|doMock|unmock|resetModules|stubGlobal|stubEnv|useFakeTimers|setSystemTime)\s*\(/u

const changesModuleState = (file: string): boolean =>
  MODULE_STATE_CALL.test(readFileSync(join(__dirname, file), 'utf-8'))

// IMPORTANT: Isolation is decided per test file. A helper making these calls
// would leak through every test file that imports it.
const helpersChangingModuleState = globSync(TEST_HELPERS, { cwd: __dirname })
  .filter((file) => !/\.(test|itest)\.ts$/u.test(file))
  .filter(changesModuleState)

if (helpersChangingModuleState.length > 0) {
  throw new Error(
    `Move these vi calls into the test files: ${helpersChangingModuleState.join(', ')}`,
  )
}

const isolatedItests = globSync(ITEST_INCLUDE, { cwd: __dirname }).filter(
  changesModuleState,
)

const sharedTest = {
  root: __dirname,
  globalSetup: [getPath('./test/global-setup.ts')],
  setupFiles: [
    'dotenv/config',
    getPath('./test/pg-reset-db-setup.ts'),
    getPath('./test/redis-reset-setup.ts'),
    getPath('./test/dynamodb-reset-setup.ts'),
    getPath('./test/silence-logger-setup.ts'),
    getPath('./test/launch-darkly-reset-setup.ts'),
    getPath('./test/msw-setup.ts'),
  ],
  // Wiping DynamoDB after large tile row tests (e.g. 10k rows) can exceed 10s.
  hookTimeout: 120_000,
  pool: 'threads' as const,
  sequence: {
    concurrent: false,
  },
  onConsoleLog: (log: string, _type: 'stdout' | 'stderr'): false | void => {
    if (log.startsWith('vite:')) {
      return false
    }
  },
}

// IMPORTANT: Each worker needs its own isolation slot. Configs that run these
// projects must cap maxWorkers at this value.
export const integrationMaxWorkers = Math.min(cpus().length, MAX_WORKER_SLOTS)

const sharedResolve = {
  alias: {
    '@': getPath('./src'),
  },
}

// Exported so the root config can register these projects directly. Vitest
// does not expand projects nested inside a project config.
export const integrationProjects = [
  {
    resolve: sharedResolve,
    test: {
      ...sharedTest,
      name: 'backend-integration',
      include: [ITEST_INCLUDE],
      exclude: isolatedItests,
      isolate: false,
      env: {
        PLUMBER_ITEST_PROJECT: 'shared',
        S3_ENDPOINT,
        LAUNCH_DARKLY_USE_TEST_DATA: 'true',
      },
    },
  },
  {
    resolve: sharedResolve,
    test: {
      ...sharedTest,
      name: 'backend-integration-isolated',
      include: isolatedItests,
      isolate: true,
      env: {
        PLUMBER_ITEST_PROJECT: 'isolated',
        S3_ENDPOINT,
        LAUNCH_DARKLY_USE_TEST_DATA: 'true',
      },
    },
  },
]

export default defineConfig({
  test: {
    maxWorkers: integrationMaxWorkers,
    projects: integrationProjects,
  },
  resolve: sharedResolve,
})
