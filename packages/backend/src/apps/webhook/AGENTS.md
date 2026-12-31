# Webhook

User guide: <https://guide.plumber.gov.sg/user-guides/start-the-workflow/webhook>

API docs:

- None. The caller is any HTTP client the user configures.

App key: `webhook`. No page to read first is known.

## App

The `catchRawWebhook` trigger starts a pipe when Plumber receives an HTTP request at the pipe's webhook URL. The request's query and body become the trigger output. The app has no actions and no connection.

### Rules

- Keep the output shape listed under "Breaking changes". Later steps reference body keys and `_query` by path.
- The shared handler serves `webhook`, `formsg` and `gathersg` (`controllers/webhooks/handler.ts`). Read those apps' `AGENTS.md` before changing it.
- Run `checkWebhookBodyShape` before storing a body. Storing deep-clones `dataOut`, which overflows the stack on deep bodies (`helpers/check-webhook-body-shape.ts`).
- A custom response body exists only for the `webhook` app (`services/trigger.ts`). Admins set `adminOverride.customWebhookResponse` in the `steps.config` column directly in the database. No mutation writes it.
- Set both `contentType` and `body` as strings. An invalid override falls back to `OK`. Test runs and live runs both return it (`controllers/webhooks/handler.ts`).
- Duplicating a pipe removes the override (`helpers/omit-copied-step-config.ts`).

### Breaking changes

- Trigger key: `catchRawWebhook`. Type `webhook`.
- URL: `<WEBHOOK_URL>/webhooks/<flowId>` (`models/step/index.ts`, `config/app/core.ts`). Callers store it, so a path or domain change breaks every caller.
- Output: `{ _query, ...body }` (`controllers/webhooks/handler.ts`).
  - `_query` holds the parsed query string. Plumber adds it only for a non-empty query.
  - Body keys sit at the top level and take precedence. A body key `_query` overrides the query.
  - With no parsed body and no query, the output is `{}`.
- Request headers are not in the output. This is a product decision.

### Auth and hosts

- Inbound only. The app defines no `auth`, so the handler skips `verifyWebhook`.
- The `WEBHOOK_URL` env var sets the host (`config/app/core.ts`). Deploy sets it per environment from `ecs/env.json`.

### Limits

- Methods: GET, POST, PUT and PATCH (`routes/webhooks.ts`). Express also routes HEAD to the GET handler.
- Every method, HEAD included, starts a run. HEAD is not a safe health check.
- Body by `Content-Type`. The parsers in `app.ts` and `routes/webhooks.ts` run before the handler. A probe against the real router confirmed each row.

| `Content-Type` | Output |
| --- | --- |
| `application/json`, UTF-8, gzip allowed | Object keys at the top level. Nested objects and arrays stay nested |
| `application/json` array | Index keys `"0"`, `"1"`, ... |
| `application/json` primitive or malformed JSON | 400 |
| `application/json` with a non-UTF charset | 415 |
| `application/x-www-form-urlencoded` | Flat string values. `b[c]` stays a literal key. A repeated key becomes an array. Over 1000 parameters returns 413 |
| `multipart/form-data` fields | String values. `b[c]` nests into `{ b: { c } }`. A file returns 415 |
| `text/plain` | One key per UTF-16 code unit (`"0"`, `"1"`, ...). An emoji takes two keys |
| Any other type, or none | Empty body. The output holds only `_query` |

- `application/vnd.api+json` and other `+json` types count as "any other type".
- Body size limit: 1 MiB (`requestBodySizeLimitBytes` in `config/app/core.ts`). Over it, Plumber returns 413.
  - JSON, text and form parsers limit the decoded size and log nothing.
  - Multipart limits incoming bytes and logs `event: webhook-body-oversized`.
- Multipart: at most 1000 fields, array index 1000 and nesting depth 100. A breach returns 400 and logs `event: webhook-multipart-rejected`.
- Body shape: depth 100 and 1000 array holes in total (`helpers/check-webhook-body-shape.ts`). A breach returns 400 and logs `event: webhook-body-shape-rejected`.
- Rate limit: per pipe in Redis, `flow.config.maxQps` per second, default 10. Over it, Plumber logs `event: webhook-rate-limited` and returns 429.
- With `flow.config.rejectIfOverMaxQps` false, a request over the limit proceeds.
- Admins set `maxQps`, `rejectIfOverMaxQps` and `isForceClogged` in `flow.config` directly in the database. No mutation writes them, and the GraphQL `FlowConfig` omits them (`graphql/schema.graphql`).
- Duplicating a pipe drops all three (`graphql/mutations/duplicate-flow.ts`).
- `isForceClogged` also makes trigger processing and action jobs for the pipe fail without retry (`services/trigger.ts`, `services/action.ts`).

### Errors

The parsers return 400, 413 and 415 before the handler runs. The handler returns the rest (`controllers/webhooks/handler.ts`). The caller receives the HTTP status. Check step shows stored test data.

| Response | Cause |
| --- | --- |
| 200 | Stored as a test run, or execution started. Body is `OK`, or the custom response |
| 400 | Malformed JSON, body too deep or too sparse, or invalid multipart |
| 404 | Flow id not a UUID, flow missing, or trigger is not a webhook trigger |
| 413 | Body over 1 MiB, or over 1000 form parameters |
| 415 | Multipart file upload, or JSON with a non-UTF charset |
| 423 | Pipe force-clogged (`flow.config.isForceClogged`) |
| 429 | Over `maxQps` with `rejectIfOverMaxQps` true |
| 500 | No execution created, or the trigger has no next step |

- The trigger step never fails with a `StepError`. Failures in later steps are those steps' errors.

### Data and logging

- The body and query are whatever the caller sends. They can hold PII. Plumber stores them as the trigger execution step's `dataOut` (`services/trigger.ts`).
- The custom response is configured per step and holds no caller data.

### Flags, dependencies, and tests

- No LaunchDarkly flag names this app.
- The frontend shows this app's configuration substep at once, with no connection step (`../../frontend/src/components/EditorRightDrawer/Step.tsx`).
- `__tests__/business-rules.critical.test.ts` and `business-rules.critical.itest.ts` pin three rules: the output shape, the 423 and 429 responses, and unpublished pipes storing a test run with no action.
- Handler tests in `controllers/__tests__/webhooks/handler.test.ts` cover the rest of the handler. `routes/__tests__/webhooks.test.ts` and `helpers/__tests__/check-webhook-body-shape.test.ts` cover parsing limits.
- `graphql/__tests__/mutations/update-flow-status.itest.ts` checks that publishing a webhook pipe adds no queue job.

### Dynamic data

None.

## Actions

None.

## Triggers

### catchRawWebhook

- Unpublished pipe: an accepted request creates a test execution and returns 200. No action runs (`controllers/webhooks/handler.ts`, `services/flow.ts`).
- Check step reads the latest test execution's `dataOut` for that pipe (`triggers/catch-raw-webhook/index.ts`). With no request yet, it pushes `{}`.
- Published pipe: the handler stores the execution and enqueues the next step itself. It bypasses the `flow` and `trigger` queues.
- Publishing adds no repeatable job (`services/flow/update-flow-status.ts`).
- `internalId` is a random UUID per request. No duplicate check applies (`services/helpers/should-trigger-proceed.ts`). Each accepted delivery to a published pipe, including a caller's retry, starts a new execution. This is intended.
- The handler waits for the enqueue, then returns without waiting for action results. The caller never sees them.

## Unresolved

None.
