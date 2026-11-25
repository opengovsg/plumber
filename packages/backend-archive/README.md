# backend-archive

Standalone ECS task that archives old Plumber execution records from Postgres to S3, and a CLI tool for rehydrating (restoring) archived executions back into Postgres.

## Overview

The archival pipeline runs nightly as a Fargate task. It:

1. **Scans** Postgres for eligible executions. Config flags pick which: deleted flows, aged-out non-test executions and aged-out test executions. The scan reads the oldest executions first. See [Archival order](#archival-order).
2. **Serialises** each execution + its steps into a gzip-compressed JSON object and writes it to S3.
3. **Verifies** the S3 object is present and non-empty.
4. **Deletes** the rows from `execution_steps` and `executions` in a single transaction (skipped in dry-run mode).

S3 key format:

```
executions/flow_id=<uuid>/year=YYYY/month=MM/execution_id=<uuid>.json.gz
test-executions/flow_id=<uuid>/year=YYYY/month=MM/execution_id=<uuid>.json.gz
```

### Archival order

A run archives the oldest executions first, so a run that stops at `ARCHIVE_MAX_RUNTIME_MS` leaves only newer rows behind.

- Each batch reads executions in `(created_at, id)` order, after the last row of the previous batch. The `executions_created_at_id_index` index serves this keyset.
- `id` breaks ties between executions created in the same millisecond.
- Each run starts at the oldest execution. It stops after a batch shorter than `ARCHIVE_BATCH_SIZE`, or at the runtime limit.
- `created_at` and `id` never change. A row archived in one batch cannot match a later batch, even on a lagging reader.
- The anti-join on `flows.test_execution_id` needs `flows_test_execution_id_index`. Without it, Postgres hash-joins, loses the index order and sorts every row past the cursor in each batch.

The order has two exceptions:

- Deleted-flow executions have no age cutoff. They are archived in `created_at` order, mixed in with old executions. After the old executions, a full run reads the rest of the index to find them.
- A row that becomes eligible mid-run behind the cursor waits for the next run. So do executions of a flow deleted after the final short batch, though they are ahead of the cursor.

The `cursor` field of `archival.batch.complete` is the `createdAt` and `id` of the batch's last row. `createdAt` is Postgres text, so it keeps microseconds.

### Holding runs for analytics

The analytics execution tables read runs from Postgres. Archival must not delete a run before the execution days it counts in are final.

- In prod and staging, each run starts by reading the analytics bucket's completion files. The earliest day since 1 April 2023 that either execution day table has not finalised is the floor. It is logged as `archival.analytics_floor`.
- Every run created, or with a step, on or after the floor is held: left in Postgres and retried the next night. A run created after the floor is held before its steps are read.
- The steps come from the reader. The delete transaction locks the run on the writer and recounts its steps. A step on or after the floor holds the run. Any other new step skips it with `archival.execution.changed`, and the next night archives it again.
- Held runs are counted in `executions_held_for_analytics` and `executionsHeldForAnalytics` in `_meta/runs`, not in the skipped counts.
- Until the analytics history is written, the floor is 1 April 2023, so every run is held.
- A bucket that cannot be read stops the run with `archival.run.error`. Nothing is archived.
- UAT and local runs export nothing, so they hold nothing.

Rehydration (`rehydrate-execution`) runs on demand (not scheduled). It reads archived objects from S3 and writes execution + step rows back into Postgres, setting an `archiveDisabled` guard on the flow to prevent the archival task from immediately re-archiving them.

---

## Running archival locally

### 1. Prerequisites

Start the dev stack (Postgres + MinIO) from the repo root if it isn't already running:

```bash
pnpm run setup
```

This also creates the `plumber-development-archive-bucket` MinIO bucket used below.

The `-local` archive commands run through `scripts/with-human-dev-env.mjs`, so you also need the 1Password desktop app unlocked and an `op-dev.json` holding an `archival` environment id. The [root README](../../README.md) covers that one-time setup.

### 2. Supply the environment

There is no `.env` file. Variables come from three places, in descending priority:

1. Shell exports, for one-off overrides.
2. The `archival` 1Password environment, which the loader fetches at spawn time and injects into the process. The `-local` scripts only.
3. [`.env-example`](.env-example), which `config.ts` loads at runtime for any key still unset. It loads only while `APP_ENV=development`.

Those placeholders already point at the dev Docker stack, so a local run needs three overrides:

| Variable          | Local value      | Why                                                                        |
| ----------------- | ---------------- | -------------------------------------------------------------------------- |
| `S3_ACCESS_KEY`   | `minio-username` | `.env-example` ships `...`, which MinIO rejects with `InvalidAccessKeyId`. |
| `S3_SECRET_KEY`   | `minio-password` | Same.                                                                      |
| `ARCHIVE_ENABLED` | `true`           | Defaults to `false`, which exits at once and logs `archival.run.disabled`. |

Keep them in the `archival` 1Password environment, or pass them inline as below.

### 3. Run the archival script

```bash
S3_ACCESS_KEY=minio-username S3_SECRET_KEY=minio-password ARCHIVE_ENABLED=true \
  pnpm --filter backend-archive run archive:backfill-local
```

1Password asks for biometric approval before the script starts. `ARCHIVE_DRY_RUN` defaults to `true`, so the run writes to S3 and deletes nothing. Set `ARCHIVE_DRY_RUN=false` for a live, destructive run.

The script logs structured JSON to stdout. Key events to look for:

| Event                              | Meaning                                                                                                                                                                            |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `archival.run.start`               | Startup — confirms `dryRun`, `retentionDays`, `batchSize`, etc.                                                                                                                    |
| `archival.analytics_floor`         | The day archival holds runs from, as `keepFrom`. Null outside prod and staging. See [Holding runs for analytics](#holding-runs-for-analytics).                                     |
| `archival.batch.complete`          | One batch processed — shows `batchArchived`, `batchSkipped`, `batchHeld`, `cursor`.                                                                                                |
| `archival.flow.archived`           | All executions for a flow have been processed — shows `executionsCount`, `testExecutionsCount`. Individual IDs are in the S3 keys.                                                 |
| `archival.run.complete`            | Final summary — `executions_archived` (real + test), `real_executions_archived`, `test_executions_archived`, `executions_skipped`, `executions_held_for_analytics`, `durationMs`.  |
| `archival.run.meta_write_failed`   | The `_meta/runs` write failed after archiving. Carries the same counts as `run.complete`.                                                                                          |
| `archival.execution.error`         | One execution failed to archive. Carries `executionId`. The row stays in Postgres and the next run retries it.                                                                     |
| `archival.execution.changed`       | The writer had more steps than the reader showed, so the run was not deleted. Carries `executionId`, `archivedSteps` and `currentSteps`. The next run overwrites its archive file. |
| `archival.execution.verify_failed` | The S3 check after upload failed. Carries `executionId`, `key` and `reason`. The row stays in Postgres and the next run retries it.                                                |

Error events carry the error under `err`. [Logs](../backend-analytics/README.md#logs) lists the fields it keeps.

### 4. Verify S3 contents

```bash
# List all archived executions for a flow
mc ls --recursive local/plumber-development-archive-bucket/executions/flow_id=<your-flow-id>/

# Inspect one object's metadata
mc stat "local/plumber-development-archive-bucket/executions/flow_id=<uuid>/year=YYYY/month=MM/execution_id=<uuid>.json.gz"

# Inspect the payload
mc cat "local/plumber-development-archive-bucket/executions/flow_id=<uuid>/year=YYYY/month=MM/execution_id=<uuid>.json.gz" \
  | gunzip | jq .
```

---

## Running against a production target

Both the archival and the rehydration script can point at a **live** Postgres and S3 bucket. Run them from a machine with network access to both.

**Set `APP_ENV` to any value other than `development`.** That stops `.env-example` from loading and drops `config.ts`'s dev defaults, so a variable you forget throws instead of quietly reaching a local `plumber_dev`.

**Set `ARCHIVE_DRY_RUN` explicitly for a backfill.** With those placeholders gone it falls back to `false`, and the run deletes rows from the target.

### From your own machine

Repoint `op-dev.json`'s `archival` entry at a 1Password environment holding the target's variables, `APP_ENV` included. Then use the `-local` scripts:

```bash
pnpm --filter backend-archive run archive:rehydrate-local --flow-id <uuid>
pnpm --filter backend-archive run archive:backfill-local
```

The loader injects that environment into the process and writes nothing to disk. Shell exports still outrank it, so you can override a single key inline.

### From a bastion host or an ECS task

1Password does not run there. Export the variables yourself and use the unsuffixed scripts, which take the shell as-is:

```bash
export APP_ENV=production
export POSTGRES_HOST=<rds-writer-endpoint>
export POSTGRES_PORT=5432
export POSTGRES_DATABASE=<db-name>
export POSTGRES_USERNAME=<db-user>
export POSTGRES_PASSWORD=<db-password>
export POSTGRES_ENABLE_SSL=true

export ARCHIVE_POSTGRES_READER_HOST=<rds-reader-endpoint>

# S3 — IAM role credentials are used automatically in AWS environments.
# Only set these if running from a machine without instance credentials.
# export S3_ACCESS_KEY=...
# export S3_SECRET_KEY=...

export ARCHIVE_BUCKET=<prod-or-staging-bucket-name>

# Backfill only. It exits at once without ARCHIVE_ENABLED.
export ARCHIVE_ENABLED=true
export ARCHIVE_DRY_RUN=true
```

Then run:

```bash
pnpm --filter backend-archive run archive:rehydrate --flow-id <uuid>
pnpm --filter backend-archive run archive:backfill
```

Both call `ts-node`, a devDependency, so the host needs a full checkout and an install that kept devDependencies. The `Dockerfile.archival` image has neither. Inside that image, call the compiled entrypoint from `/opt/plumber`:

```bash
node packages/backend-archive/dist/scripts/rehydrate-execution.js --flow-id <uuid>
```

A failed run logs `rehydration.run.error` and exits with code 1.

### Rehydration subcommands

| Goal                                                 | Command                                               |
| ---------------------------------------------------- | ----------------------------------------------------- |
| List all archived execution IDs for a flow           | `-- --flow-id <uuid>`                                 |
| Inspect a single archived execution (JSON to stdout) | `-- --flow-id <uuid> --execution-id <uuid>`           |
| Restore all executions for a flow to Postgres        | `-- --flow-id <uuid> --restore`                       |
| Restore a single execution to Postgres               | `-- --flow-id <uuid> --execution-id <uuid> --restore` |

### What `--restore` does

1. Sets `archiveDisabled: true` in the flow's `config` JSONB — prevents the nightly archival job from immediately re-archiving the restored rows.
2. Inserts the execution row (`ON CONFLICT DO NOTHING` — idempotent).
3. Inserts all step rows (`ON CONFLICT DO NOTHING` — idempotent).
4. Prints a JSON line per execution: `{ executionId, executionInserted, stepsInserted }`.

**After you are done with the restored data**, clear the re-archival guard:

```sql
UPDATE flows SET config = config - 'archiveDisabled' WHERE id = '<flow-id>';
```

---

## Exporting analytics tables

The archival task runs the analytics export each night, before it archives. Archival must not delete executions before the export reads them. [`backend-analytics`](../backend-analytics/README.md) holds the export code and describes what it writes.

`analytics:export` runs the same code by hand. It reads through the reader endpoint, `ARCHIVE_POSTGRES_READER_HOST`. For the execution tables it writes final days only, and it refuses `execution_inflight`. A provisional file shares its final file's key, and a manual snapshot would file daytime runs under yesterday.

| Flag           | Meaning                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `--tables a,b` | Silver tables to write. Default: all. [`backend-analytics`](../backend-analytics/README.md#what-the-export-writes) lists them.             |
| `--full`       | Write `flow_step` as a full copy for yesterday. Run it after a migration or script writes `steps` directly, since those skip `updated_at`. |
| `--out <dir>`  | Write the files under a local folder, at the same keys as S3. Runs in any `APP_ENV`.                                                       |
| `--s3`         | Write to `ANALYTICS_BUCKET`, exactly as the nightly job does. Runs only when `APP_ENV` is `prod` or `staging`.                             |

Pass exactly one of `--out` and `--s3`.

A local folder belongs to the database that first wrote it. The first run records `APP_ENV`, the reader host and the database in `bronze/_completion/source.json`. A later run against another database stops before writing, because the folder's completion files would make it skip days.

To export production data to your own machine, point the `archival` 1Password environment at production, as in [From your own machine](#from-your-own-machine). Then:

```bash
OUT="$(mktemp -d)"
pnpm --filter backend-archive run analytics:export-local --tables flow_transfer,dim_user --out "$OUT"
```

`dim_user` holds email addresses. `mktemp -d` creates a private folder outside the repo, so `git add` cannot stage the files. The export writes them readable only by you. A change table such as `dim_user` writes day files, and a large full copy spans part files, so read them with a glob. Check them with DuckDB:

```bash
duckdb -c "DESCRIBE SELECT * FROM read_parquet('$OUT/silver/dim_user/*.parquet')"
```

Delete the folder after the upload:

```bash
rm -rf "$OUT"
```

## Writing execution history

The nightly export writes execution days from its first night on. `analytics:execution-history` writes earlier days as final files, with completion files. [`backend-analytics`](../backend-analytics/README.md#execution-tables) describes the tables.

| Flag           | Meaning                                                                              |
| -------------- | ------------------------------------------------------------------------------------ |
| `--from`       | First Singapore day to write.                                                        |
| `--to`         | Last Singapore day, inclusive. Default: `--from`. At most the day before yesterday.  |
| `--tables a,b` | `execution_daily`, `execution_step_daily` or both. Default: both.                    |
| `--out <dir>`  | Write the files under a local folder, at the same keys as S3. Runs in any `APP_ENV`. |
| `--s3`         | Write to `ANALYTICS_BUCKET`. Runs only when `APP_ENV` is `prod` or `staging`.        |

- Days already final are skipped, so a rerun resumes where a stopped run left off. Each run logs `analytics.execution_history.planned` per table, with `requestedDays`, `skippedDays` and the first day it writes. Run one backfill at a time.
- It needs the same indexes as the nightly export, and reads through the reader endpoint one day at a time.
- Archival holds every run whose day is not final yet, from April 2023 on. It logs the floor as `archival.analytics_floor` and counts held runs in `executions_held_for_analytics`. So until this backfill finishes, archival deletes nothing in prod and staging.
- IMPORTANT: start `--from` at `2023-04-01`, the floor's first day (`EXECUTION_HISTORY_START`). A later start leaves days unwritten, so archival keeps holding every run. Days with no runs cost one empty query each.
- Attach the tables to PostHog after it finishes, inside a new source's first 7 days, when synced rows are free.

```bash
pnpm --filter backend-archive run analytics:execution-history --from 2023-04-01 --to 2026-11-23 --s3
```

## Extracting the mutation log

The archival task also extracts yesterday's GraphQL mutations from the server request log, after the silver tables. It queries `ANALYTICS_REQUEST_LOG_GROUP` with CloudWatch Logs Insights. [`backend-analytics`](../backend-analytics/README.md#mutation_log) describes the rows it writes. A gap older than 7 days needs `analytics:mutation-log --from --to --s3`.

The nightly extraction stops after 30 minutes, and each Logs Insights request after 60 seconds. Archival then starts on time, and the unwritten days stay owed to the next night. A finished run logs `analytics.mutation_log.complete` with `durationMs`. A failed run logs `analytics.mutation_log.error` with `durationMs`, and `timedOut: true` when the 30 minutes ran out.

The same run also writes `flow_edit_daily`, described in [`backend-analytics`](../backend-analytics/README.md#flow_edit_daily).

`analytics:mutation-log` runs the same code for a range of days, for example to extract history:

| Flag                 | Meaning                                                                                                                                                                                                                                                             |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--from YYYY-MM-DD`  | First Singapore day.                                                                                                                                                                                                                                                |
| `--to YYYY-MM-DD`    | Last Singapore day, inclusive. Default: `--from`.                                                                                                                                                                                                                   |
| `--log-group <name>` | Server log group, with `--out` only. Default: `ANALYTICS_REQUEST_LOG_GROUP`. Skips the step and user lookups, since the database reader may belong to another environment.                                                                                          |
| `--out <dir>`        | Write the files under a local folder, at the same keys as S3. Runs in any `APP_ENV`.                                                                                                                                                                                |
| `--s3`               | Write to `ANALYTICS_BUCKET`, exactly as the nightly job does. Runs only when `APP_ENV` is `prod` or `staging`. Finished days only, since a completion file marks the day done. Reads `ANALYTICS_REQUEST_LOG_GROUP`, so the source matches the bucket's environment. |

A local folder also records its log group in `bronze/_completion/source.json`. A later run with another log group stops before writing.

The query reads AWS credentials from the default chain. To try one day against production from your own machine:

```bash
OUT="$(mktemp -d)"
pnpm --filter backend-archive run analytics:mutation-log-local --from 2026-11-05 --log-group plumber-prod/ecs/application-server --out "$OUT"
```

That checks the query and parsing only. `--log-group` skips the lookups, so `deleteStep` and `register_connection` rows have no pipe, and MCP rows have no user. `flow_edit_daily` then leaves out every MCP row. To check the lookups and `flow_edit_daily` too, point the `archival` 1Password environment at production, as in [From your own machine](#from-your-own-machine), with `ANALYTICS_REQUEST_LOG_GROUP` set to the production log group. Then run without `--log-group`:

```bash
OUT="$(mktemp -d)"
pnpm --filter backend-archive run analytics:mutation-log-local --from 2026-11-05 --out "$OUT"
```

Logs Insights bills about $0.0076 per GB scanned. One day of the server log is about 0.4 GB. Each day logs `analytics.mutation_log.day.scanned` as soon as its queries return, before any lookup or upload. It carries `bytesScanned`, summed over every query that day ran, split windows included, and `queries`, the number of those queries. `bytesScanned` is null when any query returned no statistics. A query still running when its poll times out or is aborted is stopped with `StopQuery`.

## Counting archived steps by app and action

Each archival run writes a summary object to `_meta/runs/{runAt}.json` in the bucket. The `stepCounts` field breaks down the number of archived steps by SGT date → `appKey` → `actionKey` for that run.

### Single run (local / MinIO)

```bash
# Find the runAt timestamp in the startup log (archival.run.start → "runAt" field), then:
mc cat "local/plumber-development-archive-bucket/_meta/runs/<runAt>.json" | jq '.stepCounts'
```

Output shape:

```json
{
  "2026-07-27": {
    "formsg": { "submitForm": 42 },
    "slack":  { "sendMessage": 17, "findMessage": 3 }
  },
  ...
}
```

Dates are keyed by the step's `created_at`, converted to SGT (not the archival run date) — a single run can span many historical dates since it works through a backlog of eligible executions.

`nullStepCount` in the same object captures steps where `appKey` or `key` could not be resolved (pre-denormalisation rows).

> **Note:** only non-test-run executions (`test_run = false`) contribute to `stepCounts`. Test executions are archived but their steps are excluded from the breakdown.

`executionsArchived` counts real and test executions. `realExecutionsArchived` and `testExecutionsArchived` split it by `test_run`.

### Aggregate across all runs (local)

To get cumulative counts by date across every run stored in the bucket, download all meta files and sum them. Because the same date can appear in multiple run files (old backlog dates get touched across several runs), group by date + app + action rather than assuming one date lives in one file:

```bash
mc ls local/plumber-development-archive-bucket/_meta/runs/ \
  | awk '{print $NF}' \
  | while read -r f; do
      mc cat "local/plumber-development-archive-bucket/_meta/runs/$f"
    done \
  | jq -s '
      [ .[] | select(.dryRun == false) | .stepCounts | to_entries[] |
        .key as $date | .value | to_entries[] |
        .key as $app | .value | to_entries[] |
        { date: $date, app: $app, action: .key, count: .value } ]
      | group_by(.date + "." + .app + "." + .action)[]
      | { date: .[0].date, app: .[0].app, action: .[0].action, count: ([.[].count] | add) }
    ' \
  | jq -s 'sort_by(.date, -.count)'
```

The `select(.dryRun == false)` filter excludes dry-run files, which would double-count executions that were never actually deleted.

### Aggregate across all runs (production S3)

```bash
aws s3 ls s3://<bucket>/_meta/runs/ \
  | awk '{print $NF}' \
  | while read -r f; do
      aws s3 cp "s3://<bucket>/_meta/runs/$f" - 2>/dev/null
    done \
  | jq -s '
      [ .[] | select(.dryRun == false) | .stepCounts | to_entries[] |
        .key as $date | .value | to_entries[] |
        .key as $app | .value | to_entries[] |
        { date: $date, app: $app, action: .key, count: .value } ]
      | group_by(.date + "." + .app + "." + .action)[]
      | { date: .[0].date, app: .[0].app, action: .[0].action, count: ([.[].count] | add) }
    ' \
  | jq -s 'sort_by(.date, -.count)'
```

---

## Configuration reference

| Variable                           | Required       | Default                  | Description                                                                                                                                  |
| ---------------------------------- | -------------- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_ENV`                          | no             | `development`            | Any value other than `development` skips the `.env-example` fallback and the dev defaults below.                                             |
| `POSTGRES_HOST` / `RDS_PROXY_HOST` | yes (dev/prod) | —                        | Postgres writer host. `RDS_PROXY_HOST` takes precedence.                                                                                     |
| `POSTGRES_PORT`                    | no             | `5432`                   | Postgres port.                                                                                                                               |
| `POSTGRES_DATABASE`                | yes            | `plumber_dev` (dev only) | Database name.                                                                                                                               |
| `POSTGRES_USERNAME`                | yes            | `postgres` (dev only)    | Database user.                                                                                                                               |
| `POSTGRES_PASSWORD`                | no             | —                        | Database password.                                                                                                                           |
| `POSTGRES_ENABLE_SSL`              | no             | `false`                  | Set to `true` for SSL connections (required in prod).                                                                                        |
| `ARCHIVE_POSTGRES_READER_HOST`     | **yes**        | —                        | Postgres reader host for eligibility scans. Use `localhost` for local dev.                                                                   |
| `S3_ENDPOINT`                      | yes (dev)      | —                        | S3-compatible endpoint URL (MinIO in dev). Not required in AWS — uses IAM.                                                                   |
| `S3_ACCESS_KEY`                    | yes (dev)      | —                        | S3 access key (MinIO in dev).                                                                                                                |
| `S3_SECRET_KEY`                    | yes (dev)      | —                        | S3 secret key (MinIO in dev).                                                                                                                |
| `ARCHIVE_BUCKET`                   | **yes**        | —                        | S3 bucket name for archived objects.                                                                                                         |
| `ARCHIVE_ENABLED`                  | no             | `false`                  | Must be `true` for the archival script to do anything.                                                                                       |
| `ARCHIVE_DRY_RUN`                  | no             | `false`                  | When `true`, writes to S3 but skips Postgres deletes.                                                                                        |
| `ARCHIVE_RETENTION_DAYS`           | no             | `365`                    | Executions older than this are eligible for archival.                                                                                        |
| `ARCHIVE_BATCH_SIZE`               | no             | `500`                    | Executions fetched per batch.                                                                                                                |
| `ARCHIVE_BATCH_SLEEP_MS`           | no             | `2000`                   | Sleep between batches to reduce DB load.                                                                                                     |
| `ARCHIVE_INTRA_BATCH_CONCURRENCY`  | no             | `10`                     | Concurrent S3 uploads within a batch.                                                                                                        |
| `ARCHIVE_MAX_RUNTIME_MS`           | **yes**        | —                        | Wall-clock limit for a single run (ms). Set to `0` to disable.                                                                               |
| `ARCHIVE_DELETED_FLOWS_ONLY`       | no             | `false`                  | Restrict archival to executions belonging to soft-deleted flows.                                                                             |
| `ARCHIVE_TEST_RUNS`                | no             | `false`                  | When `ARCHIVE_DELETED_FLOWS_ONLY=true`, also archive test executions on active flows. Has no effect when `ARCHIVE_DELETED_FLOWS_ONLY=false`. |
| `ANALYTICS_BUCKET`                 | yes (prod)     | —                        | S3 bucket for the analytics `bronze/` and `silver/` files.                                                                                   |
| `ANALYTICS_REQUEST_LOG_GROUP`      | yes (prod)     | —                        | Server log group the mutation log is extracted from.                                                                                         |

---

## Running tests

Run checks through Turbo. It builds `backend-analytics` first, and this package imports that build. The bare package scripts fail with `TS2307` on a clean checkout.

```bash
pnpm exec turbo run typecheck --filter=backend-archive
pnpm exec turbo run test:unit --filter=backend-archive
```

The analytics export tests live in [`backend-analytics`](../backend-analytics/README.md#running-tests).

---

## Production deployment

The archival task runs as a scheduled ECS Fargate task built from `Dockerfile.archival`. The task definition template is at [`ecs/archival-task-definition.json`](../../ecs/archival-task-definition.json). All secrets are sourced from AWS Secrets Manager — no plaintext values in the task definition.

The task's IAM role provides S3 credentials, so `S3_ACCESS_KEY` and `S3_SECRET_KEY` are not needed. The scheduled task calls the compiled entrypoint directly and never touches the pnpm scripts above.
