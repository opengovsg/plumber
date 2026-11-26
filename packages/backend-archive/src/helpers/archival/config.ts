import path from 'node:path'

import { config } from 'dotenv'

// Placeholders backstop missing keys. Local dev gets its real values from 1Password,
// which dotenv never overrides.
// IMPORTANT: without the guard, placeholders would satisfy a deployed environment's
// missing-env-var checks.
if ((process.env.APP_ENV ?? 'development') === 'development') {
  config({ path: path.resolve(__dirname, '../../../.env-example') })
}

const isDev = (process.env.APP_ENV ?? 'development') === 'development'

const requireInt = (name: string, defaultValue: number): number => {
  const raw = process.env[name]
  const value = Number.parseInt(raw ?? String(defaultValue), 10)

  if (isNaN(value)) {
    throw new TypeError(`${name} must be a valid integer, got: "${raw}"`)
  }

  return value
}

const requireString = (name: string): string => {
  const value = process.env[name]

  if (!value) {
    throw new Error(`${name} must be set`)
  }

  return value
}

const requireIntStrict = (name: string): number => {
  const raw = process.env[name]

  if (raw === undefined || raw === '') {
    throw new Error(`${name} must be set`)
  }

  const value = Number.parseInt(raw, 10)

  if (isNaN(value)) {
    throw new TypeError(`${name} must be a valid integer, got: "${raw}"`)
  }

  return value
}

// Falls back to devDefault in dev; throws in non-dev envs.
const devString = (name: string, devDefault: string): string => {
  const value = process.env[name]

  if (value) {
    return value
  }

  if (isDev) {
    return devDefault
  }

  throw new Error(`${name} must be set`)
}

export const archivalConfig = {
  isDev,
  // Postgres: mirrors backend's config/app/db.ts
  postgresHost:
    process.env.RDS_PROXY_HOST ?? devString('POSTGRES_HOST', 'localhost'),
  postgresPort: requireInt('POSTGRES_PORT', 5432),
  postgresDatabase: devString('POSTGRES_DATABASE', 'plumber_dev'),
  postgresUsername: devString('POSTGRES_USERNAME', 'postgres'),
  postgresPassword: process.env.POSTGRES_PASSWORD,
  postgresEnableSsl: process.env.POSTGRES_ENABLE_SSL === 'true',
  // Postgres reader endpoint for archival read traffic (eligibility scan,
  // execution_steps fetch, Phase 5 cleanup fetches). Must be set explicitly —
  // reads never fall back to the writer. Use localhost for local dev.
  postgresReaderHost: requireString('ARCHIVE_POSTGRES_READER_HOST'),
  // S3 dev credentials (prod uses IAM role — no explicit credentials needed)
  s3Endpoint: isDev ? requireString('S3_ENDPOINT') : process.env.S3_ENDPOINT,
  s3AccessKey: isDev
    ? requireString('S3_ACCESS_KEY')
    : process.env.S3_ACCESS_KEY,
  s3SecretKey: isDev
    ? requireString('S3_SECRET_KEY')
    : process.env.S3_SECRET_KEY,
  // Archival job settings
  archiveEnabled: process.env.ARCHIVE_ENABLED === 'true',
  archiveDryRun: process.env.ARCHIVE_DRY_RUN === 'true',
  archiveRetentionDays: requireInt('ARCHIVE_RETENTION_DAYS', 365),
  archiveBatchSize: requireInt('ARCHIVE_BATCH_SIZE', 500),
  archiveBatchSleepMs: requireInt('ARCHIVE_BATCH_SLEEP_MS', 2000),
  archiveBucket: requireString('ARCHIVE_BUCKET'),
  // When true, only archive executions belonging to soft-deleted flows.
  // Use for phased rollout: archive low-risk data first.
  // TODO: remove this flag (and the fast-path branch in run-archival-loop.ts)
  // once the deleted-flows phase has been verified and we move to archiving all flows.
  archiveDeletedFlowsOnly: process.env.ARCHIVE_DELETED_FLOWS_ONLY === 'true',
  // When archiveDeletedFlowsOnly is true, also archive test_run=true executions
  // on active flows (subject to the retention cutoff). Has no effect when
  // archiveDeletedFlowsOnly is false — the full three-branch query includes
  // test executions regardless.
  archiveTestRuns: process.env.ARCHIVE_TEST_RUNS === 'true',
  // Number of executions processed concurrently within each batch.
  // Must be >= 1. Reader pool max should be >= this value; writer max >= this value.
  archiveIntraBatchConcurrency: requireInt(
    'ARCHIVE_INTRA_BATCH_CONCURRENCY',
    10,
  ),
  // Wall-clock limit for a single archival run. The loop exits cleanly once
  // this is exceeded so the task finishes well within the nightly schedule window.
  archiveMaxRuntimeMs: requireIntStrict('ARCHIVE_MAX_RUNTIME_MS'),
  appEnv: process.env.APP_ENV ?? 'development',
  analyticsBucket: process.env.ANALYTICS_BUCKET,
  analyticsRequestLogGroup: process.env.ANALYTICS_REQUEST_LOG_GROUP,
}
