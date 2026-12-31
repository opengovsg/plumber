# Scheduler

User guide: <https://guide.plumber.gov.sg/user-guides/start-the-workflow/scheduler>

API docs:

- None. The app calls no third party. BullMQ repeatable jobs on the `flow` queue run the schedule.

App key: `scheduler`. No page to read first is known.

## App

A scheduler trigger starts a pipe every hour, day, week or month. Hourly runs on the hour. The other triggers let the user choose the hour. The app has four triggers and no actions, connection or dynamic data. Times are Singapore time.

### Rules

- Keep every saved parameter key, trigger key and output key listed under "Breaking changes". Saved pipes, templates and later steps reference them by name.
- Call `run` through the trigger object. `run` reads `this.getInterval`, so a detached call throws (`services/flow.ts`, `services/__tests__/flow.test.ts`).
- `getInterval` is the one source of each cron pattern. Publishing and the reconciler's missed-run check both call it (`services/flow/update-flow-status.ts`, `services/reconciler/checks/scheduler-pipes/missed-runs.ts`).
- A changed `getInterval` reaches a published pipe only on its next publish. The repeatable job keeps the pattern it was added with.
- Each live `run` still parses the current pattern, so a pattern that fails to parse breaks running pipes before they republish (`triggers/*/index.ts`).
- Keep `getInterval` non-empty. Publishing falls back to a 15-minute pattern when it returns nothing (`services/flow/update-flow-status.ts`).
- The reconciler checks missing or overdue schedules after the grace period. It infers extra ticks from the current pattern, so a pattern change can distort that count.
- Keep cron patterns at minute 0. Every pattern in `common/cron-times.ts` starts with `0`.
- Do not align `weekday` with `day_of_week`. The `weekday` parameter uses cron numbering (Sunday is 0). The output `day_of_week` uses Luxon numbering (Sunday is 7).
- Users can reference any output key as a variable. Treat every output key and format as fixed.
- Keep the cron time zone at Asia/Singapore. Publishing passes no `tz`, so BullMQ uses the container's `TZ`. The reconciler hardcodes `Asia/Singapore` to match (`services/reconciler/checks/scheduler-pipes/missed-runs.ts`).

### BullMQ upgrades

- Schedules depend on BullMQ internals. A BullMQ bump or rollback can break publish, unpublish and the reconciler for pipes already published.
- `@taskforcesh/bullmq-pro` 7.44.0 pins `bullmq` 5.70.2 (`package.json`, `pnpm-lock.yaml`). Repeatable jobs are deprecated in favor of job schedulers. The migration is deferred.
- Two repeat zset member formats are live. Pipes published under 5.7.8 use `flow-<id>:<id>:::<cron>`. Later pipes use the custom key `flow-<id>` (`services/reconciler/checks/scheduler-pipes/classify-schedules.ts`).
- Publishing passes `key: flow-<flowId>`, so every version stores a member Plumber controls (`services/flow/update-flow-status.ts`).
- Unpublish finds the member by `flow-<flowId>` prefix. `removeRepeatable(name, pattern, jobId)` rebuilds the member with the running version's recipe and misses the other format.
- Unpublish removes three things: the zset entry, the `repeat:<member>` metadata hash, and the delayed next-run job. Neither version cleans up the other version's keys.
- `getRepeatDelayedJobIds` returns every delayed job id either version could have used (`helpers/repeatable-jobs.ts`).
- Before a BullMQ bump, run the scheduler critical tests. Also check the reconciler and a rollback against a real Redis.

### Breaking changes

- Trigger keys: `everyHour`, `everyDay`, `everyWeek`, `everyMonth`. The reconciler selects published scheduler pipes by these keys (`services/reconciler/checks/scheduler-pipes/fetch-published-scheduled-pipes.ts`).
- Parameter keys: `triggersOnWeekend` (hourly, daily), `hour` (daily, weekly, monthly), `weekday` (weekly), `day` (monthly).
- Templates store `hour` as a string, for example `'10'` (`db/storage/for-each-reminder.ts`). The dropdowns store numbers. Both build the same cron string.
- Output keys (`common/get-date-time-object.ts`):
  - Luxon `toObject()` keys: `year`, `month`, `day`, `hour`, `minute`, `second`, `millisecond`.
  - `ISO_date_time`: ISO 8601 with the `+08:00` offset.
  - `pretty_date`: `dd MMM yyyy`, for example `01 Nov 2023`.
  - `pretty_time`: Luxon `TIME_WITH_SECONDS` in the `en-SG` locale (`config/datetime.ts`).
  - `pretty_day_of_week`: full weekday name (`cccc`).
  - `day_of_week`: 1 for Monday to 7 for Sunday.
- Variable labels for the four `pretty`/`ISO` keys come from `triggers/get-data-out-metadata.ts`. Other keys show their raw name.
- The repeatable job key is `flow-<flowId>` and its `jobId` is the flow id. Unpublish and the reconciler find jobs by that prefix (`services/flow/update-flow-status.ts`, `services/reconciler/checks/scheduler-pipes/classify-schedules.ts`).

### Auth and hosts

- No connection and no outbound host.
- Server and worker containers get `TZ=Asia/Singapore` from `ecs/env.json`. Deploy merges it into containers 0 and 1 (`.github/workflows/deploy.yml`).
- Luxon's default zone is `Asia/Singapore` and its locale is `en-SG` in every process (`config/datetime.ts`).
- Staging deploys through the same workflow and file. The repo sets no `TZ` for local dev, so a local process uses the machine's zone.
- Cron patterns resolve in the process `TZ`. Output values format in Luxon's Singapore default. The two agree only when `TZ` is Singapore.

### Limits

- The smallest interval is one hour, with no minute choice. This is a product decision. The hour choices are 0 to 23, always at minute 0 (`common/constants.ts`).
- Hour, weekday and day dropdowns set `variables: false`. A user cannot schedule from a variable.
- The weekend choice exists only on hourly and daily. With it off, the pattern ends in `1-5` (Monday to Friday).
- Monthly accepts days 29 to 31. Cron matches only real dates, so day 31 skips months with 30 days or fewer.
- Publishing adds one repeatable job (`services/flow/update-flow-status.ts`). Only the next tick has a delayed job at any time.
- If workers are down past a tick, that tick runs late. Ticks between it and now get no job and never run (`services/reconciler/checks/scheduler-pipes/missed-runs.ts` header comment). This is intended. Workers being down is an incident, handled outside the app.
- Flow jobs do not retry (`workers/flow.ts`). A stalled flow job runs again.
- The flow worker logs `event: schedule-run-started` with `latenessMs` and `flowActive` on the first attempt of a scheduled job, after loading the pipe (`workers/flow.ts`).
- The reconciler counts missed runs and does not re-run them. It logs `event: reconciler-missed-run` with a `reason` per run (`services/reconciler/checks/scheduler-pipes/count-missed-runs.ts`). The metric is `plumber.executions.missed`.
- A run counts as missed after `SCHEDULE_MISSED_RUN_GRACE_SECONDS`, default 900, at most 3600 (`services/reconciler/checks/scheduler-pipes/config.ts`). The look-back is 7 days.

### Errors

| Where | Cause | User sees | `kind` |
| --- | --- | --- | --- |
| Trigger `run` | Trigger has no `getInterval` | `Trigger is missing getInterval` | internal |
| Publish | `flowQueue.add` fails | The publish fails and the pipe stays unpublished | n/a |
| Unpublish | No repeatable job found | Nothing. Unpublish succeeds and logs `Bug: No repeatable job found ...` | n/a |
| Unpublish | Leftover Redis key cleanup fails | Nothing. Logs `Failed to clean leftover repeatable Redis keys after unpublish` | n/a |

- `processFlow` stores any error from `run`, except `EarlyExitError`, as the trigger output's `error` (`services/flow.ts`). Setup errors before `run` throw instead.
- The flow worker queues that error for the trigger worker, which stores a failed trigger execution (`workers/flow.ts`, `services/trigger.ts`).
- The publish transaction rolls back when the queue call fails. `graphql/__tests__/mutations/update-flow-status.itest.ts` covers it ("transaction rollback").

### Data and logging

- No PII. The output holds only date and time values.
- Logs record flow ids, job ids, lateness and job keys.

### Flags, dependencies, and tests

- No LaunchDarkly flag names this app.
- Templates in `db/storage/` start with scheduler triggers (`for-each-reminder.ts`, `send-message-to-a-slack-channel.ts`).
- The reconciler `scheduler-pipes` check imports this app's triggers (`services/reconciler/checks/scheduler-pipes/`).
- `__tests__/business-rules.critical.test.ts` and `business-rules.critical.itest.ts` pin three rules.
  - Every output key and format stays fixed.
  - Live run output is in Singapore time.
  - Publish and unpublish handle both repeat key formats, including legacy 5.7.8 entries in a real Redis.
- Reconciler critical tests cover missed-run rules in `services/reconciler/checks/scheduler-pipes/__tests__/` (`missed-runs`, `classify-schedules` and `count-missed-runs`).
- `graphql/__tests__/mutations/update-flow-status.itest.ts` covers publish validation and rollbacks. `workers/__tests__/flow.itest.ts` covers the flow worker's logs.

### Dynamic data

None.

## Actions

None.

## Triggers

Each trigger has its own `run` with the same body and output (`triggers/every-hour/index.ts`, `every-day`, `every-week`, `every-month`).

- A live run reports `DateTime.now()` at processing time, not the scheduled tick. A late run reports the late time. This is intended.
- A test run reports the next tick from `getNextCronDateTime`, so it shows a future time (`common/get-next-cron-date-time.ts`). It parses the cron pattern in the process `TZ`.
- `internalId` is the processing time in milliseconds. No duplicate check applies (`services/helpers/should-trigger-proceed.ts`).
- A flow job that stalls after enqueueing its trigger job reruns `processFlow` with a new `internalId`. That tick then creates a second execution (`workers/flow.ts`).
- The flow worker skips a job for an unpublished pipe and logs `Flow is not active but scheduled`.

### everyHour

- Pattern `0 * * * *`, or `0 * * * 1-5` with `triggersOnWeekend` false. The default is false.

### everyDay

- Pattern `0 <hour> * * *`, or `0 <hour> * * 1-5` with `triggersOnWeekend` false.

### everyWeek

- Pattern `0 <hour> * * <weekday>`. `weekday` is 1 to 6 for Monday to Saturday and 0 for Sunday.

### everyMonth

- Pattern `0 <hour> <day> * *`. `day` is 1 to 31.

## Unresolved

None.
