# FormSG

User guide: <https://guide.plumber.gov.sg/user-guides/start-the-workflow/formsg>

API docs:

- Read first: the FormSG SDK README, in the FormSG monorepo: <https://github.com/opengovsg/FormSG/blob/develop/packages/sdk/README.md>. It covers payload versions, the v4 fields, MRF `workflowContent` and webhook retries.
- The README targets SDK 8.2 and later. Plumber pins `@opengovsg/formsg-sdk` 7.2.0 (`packages/backend/package.json`). Check each example against 7.2.0.
- Version 2.1 to 4 changes: <https://github.com/opengovsg/FormSG/blob/develop/packages/sdk/docs/migrating-to-latest.md>
- The old `opengovsg/formsg-javascript-sdk` repo is stale. The SDK moved to `packages/sdk` in the FormSG repo.
- No doc covers payload versions 1 or 3. Read the FormSG source for them.

App key: `formsg`.

## App

A FormSG storage-mode form starts a pipe on each submission. A multi-respondent form (MRF) also resumes the same execution at each later stage. The app has one trigger, `newSubmission`, and one hidden action, `mrfSubmission`.

### Rules

- Keep every output path listed under "Breaking changes". `__tests__/auth/decrypt-form-response.contract.critical.test.ts` snapshots v4 `fields`, `submissionId`, `submissionTime`, `formId` and `verifiedSubmitterInfo`. It does not cover `paymentContent`, `workflowContent` or S3 ids. Adding a key is fine. Changing one needs user sign-off.
- Never log answer values. They are respondent PII (`auth/helpers/log-unsupported-payload.ts`). Log field ids, types and Zod issue paths only.
- Vet every attachment URL with `areAttachmentUrlsTrusted` before downloading. The signature does not cover the body, so a forged URL could reach an internal service (`auth/trusted-attachment-urls.ts`).
- Never attach an axios error as a `cause` or log it. Use `sanitiseError` (`auth/download-encrypted-attachment.ts`). It drops the presigned URL and response body.
- Keep the attachment download budget under FormSG's 10 s webhook timeout. Decryption runs on the web tier before the 200 (`auth/download-encrypted-attachment.ts`).
- Do not let users create, delete, rename or reorder `mrfSubmission` steps. Testing the trigger syncs them with the form (`triggers/new-submission/create-mrf-steps.ts`, `graphql/mutations/rename-step.ts`).
- Do not use a dot in an output key. Dots delimit variable paths. Field ids have dots replaced with `_` (`auth/decrypt-form-response.ts`, `common/myinfo-child-subfields.ts`).
- Versions 1 and 3 are legacy. Storage-mode forms send payload 2.1 to Plumber. MRF forms send v4. FormSG applies `FORMAT_FOR_PLUMBER_WEBHOOKS` to MRF forms only (FormSG `packages/shared/types/form/form.ts`). Plumber keeps the older paths in case an old payload arrives. Only v4 output is pinned.
- Fall back to v4 processing only for an empty response map. Version 4 can still wrap v3-shaped responses (`auth/decrypt-form-response.ts`).
- Two functions named `processResponsesV3` and `processResponsesV4` map the same fields differently. V4 restores omitted optional fields and maps MyInfo children. V3 does neither.
- Two `CHECKBOX_OTHERS_MARKER` constants exist, one per processor. Keep them equal.

### Breaking changes

- Parameter keys: `nricFilter` (`none`, `remove`, `mask`, `hash`). `mrf` holds the parsed stage and is system-managed.
- Connection keys: `formId` (URL or 24-character id), `privateKey`. Verification adds `screenName` and `env`.
- Step config: `config.approval.branch` (`reject`) and `config.approval.stepId` mark a reject-branch step.
- Output paths: `fields.<fieldId>.{question, answer, answerArray, fieldType, order}`, `fields.<fieldId>.filename`, `submissionId`, `submissionTime`, `formId`.
- Optional output paths: `verifiedSubmitterInfo.{uinFin, sgidUinFin, cpUid, cpUen}`, `paymentContent.*`, `workflowContent`.
- Encodings that pipes read as text:
  - `submissionTime` is ISO 8601 in SGT. MRF uses the last submitted stage's time (`auth/helpers/compute-submission-time.ts`).
  - Dates are `dd MMM yyyy`. FormSG sends `dd/MM/yyyy`.
  - Address `answerArray` has 5 items. Level and unit merge into `#<level>-<unit>`.
  - Checkbox and radio "Others" become `Others: <text>`.
  - A signature becomes `Signature captured` or `''`.
  - A table `answer` is a JSON string of `rows`, `columns` and `inputSource` (`common/process-table-field.ts`). Column ids are hex of `Col N`.
  - A MyInfo child subfield key is `childrenbirthrecords_<fieldId>_<attr>_<index>`.
  - An attachment `answer` is an S3 id `s3:<bucket>:<submissionId>[-<stage>]/<fieldId>/<filename>`.
  - NRIC is uppercased. Hash is `sha256(nric + flowId)`, so a duplicated pipe hashes differently. Mask keeps the last 4 characters.
  - `uinFin` and `sgidUinFin` always hold the same value. A `(Step N)` key suffix is stripped.

### Auth and hosts

- The connection is user-added. The user pastes the form URL and drops the form secret key (`auth/index.ts`).
- The host comes from the form URL. `form.gov.sg` and `www.form.gov.sg` are prod. `stg.` and `uat.` subdomains are those envs. A bare 24-character id is prod (`common/form-env.ts`).
- API base is `https://form.gov.sg/api` or `https://<env>.form.gov.sg/api` (`common/before-request.ts`). The SDK runs in staging mode for `stg` and `uat`.
- Verification GETs the public form `/v3/forms/:formId`. It checks storage mode and that the secret key matches the public key (`auth/verify-credentials.ts`).
- `isStillVerified` reruns verification. It rewrites `screenName`, so a renamed form renames the connection.
- A non-prod connection gets the label prefix `[STG] ` or `[UAT] `.
- A form that is not public returns 404 with `isPageFound`. Verification fails with `Ensure form is public` (`triggers/new-submission/fetch-form-schema.ts`).
- Webhook registration PATCHes `/public/v1/admin/forms/:formId/settings` with Plumber's per-env API key and the acting user's email (`common/webhook-settings.ts`). Keys come from `FORMSG_API_KEY`, `FORMSG_STAGING_API_KEY` and `FORMSG_UAT_API_KEY` (`config/app-env-vars/formsg.ts`).
- FormSG returns 403 when the email is not an owner or editor, and 422 when the email has no FormSG account.
- Registration sets `isRetryEnabled: true`, so FormSG re-delivers failed webhooks. FormSG retries any non-2xx response, including Plumber's 429 and 401, and timeouts.
- FormSG waits 10 s and follows no redirects. It retries 6 times at about 5 min, 1 h, 2 h, 4 h, 8 h and 20 h after the first attempt (FormSG `apps/backend/src/app/modules/webhook/webhook.constants.ts`). It ignores `Retry-After`.
- Each retry has a new signature and new presigned attachment URLs. The URLs expire after 1 hour.
- Registration overwrites any existing webhook. Verification first warns that another endpoint will be overridden. A `plumber.gov.sg` URL gets the other-pipe warning instead.
- Pipe transfer nulls the connection. Every delivery then gets 401 and logs `event: formsg-missing-connection`.
- Secret keys do not expire. Staging Plumber may connect a prod form and overwrite its webhook. This is allowed.

### Limits

- Webhook deliveries are rate-limited per pipe in Redis (`controllers/webhooks/handler.ts`). The default is 10 per second from `flow.config.maxQps`. Over it, Plumber logs `event: webhook-rate-limited` with `ownerEmail` and `fromFormSg`.
- `fromFormSg` only records that the signature header is present. It is unverified.
- Plumber then returns 429. With `flow.config.rejectIfOverMaxQps` false, the delivery proceeds instead.
- The `{app-actions-formsg}` queue runs only `mrfSubmission` on the sub-trigger worker (`queue/index.ts`, `workers/helpers/make-sub-trigger-worker.ts`).
- Each worker runs `WORKER_ACTION_CONCURRENCY` jobs at a time, default 10 (`config/app/core.ts`). There is no group rate limit. `isQueueDelayable` is false.
- The sub-trigger worker wraps errors from the action onward in `UnrecoverableError`. Those never retry.
- Step, flow, execution and connection lookups run before that block. Their errors retry up to `MAX_JOB_ATTEMPTS` (default 10) under `DEFAULT_JOB_OPTIONS`.
- Attachment downloads: 3 attempts, 2 s each, 5 s total, full-jitter backoff from 200 ms. They retry 429, 500, 502, 503 and 504 only. Each retry logs `event: formsg-attachment-download-retry`.
- Attachment uploads to S3 run synchronously on the web tier (`auth/helpers/store-attachment-in-s3.ts`).
- FormSG caps attachments at 20 MB per submission. Each field sets its own cap of 1 to 20 MB, and holds up to 20 files.
- FormSG's production API rate limit is Unknown. Its code defaults the settings API to 100 requests per minute per IP per instance, overridable by env. Over it, FormSG returns 429.

### Errors

Connection and registration errors are plain `Error`s. The user sees their message in the connection modal. Mappings live in `auth/verify-credentials.ts`, `common/webhook-settings.ts`, `triggers/new-submission/index.ts` and `actions/mrf-submission/index.ts`.

| Where | Cause | User sees | `kind` |
| --- | --- | --- | --- |
| Verify, in check order | Bad key format, bad form id, bad URL, unsupported env | `Invalid secret key format`, `Invalid form id`, `Invalid form url`, `The FormSG URL is invalid` | n/a |
| Verify | Form missing, not storage mode, key mismatch | `Form does not exist`, `Form is not a storage mode form`, `Invalid secret key` | n/a |
| Verify | 404 with `isPageFound` / other HTTP error | `Ensure form is public` / `Unable to fetch form. Form might not exist.` | n/a |
| Register webhook (throws) or verify webhook (returns a failed result) | 403 / 422 / other | Owner-or-editor message / FormSG account message / `try again later` | n/a |
| Trigger test | No connection | `Missing FormSG connection` | config |
| Trigger test | Bad test metadata / MRF sync failure / MRF removal failure | `Something went wrong` / `Error syncing MRF steps` / `Error removing MRF steps` | internal |
| Trigger test | Unparsable workflow | `Invalid MRF data` | internal |
| Trigger test | Schema fetch or sample submission fails | `We could not test this step`, with the plain `Error` message in expandable details | internal |
| `mrfSubmission` | Bad `mrf` parameter / no previous step / bad `submittedSteps` | `Misconfigured MRF step` / `Previous executable step not found` / `Invalid MRF data: ...` | internal |

- Webhook failures show the user nothing. The handler returns 401 for a bad signature, failed decryption, an untrusted URL or no connection.
- No FormSG code builds a solution from `HttpError.message`.

### Data and logging

- Every answer is respondent PII. NRIC, MyInfo, children, verified submitter info, payment payer name and attachment filenames included.
- `paymentContent` is not encrypted by FormSG. Plumber copies it as-is.
- IMPORTANT: `event: formsg-verified-email-whitelist` logs OTP-verified respondent emails by design. Logging emails is accepted. A test pins it ("logs which emails were actually whitelisted").
- `registerWebhookUrl` and `verifyWebhookUrl` errors log the acting user's email and FormSG's response body (`common/webhook-settings.ts`). This is accepted. An editor can register a shared connection, so the email may not be the owner's. The body holds no submission data.
- `event: formsg-untrusted-attachment-url` logs the rejected URLs.
- `event: formsg-unparsable-children-answer` logs Zod issues. They hold paths and types, not values.
- Stored S3 objects carry `flowId`, `stepId`, `executionId` and `formId` metadata. They are tagged `transitive` for a published pipe and `test` otherwise.
- Webhook uploads run before the execution exists, so `executionId` is `''`. `formId` is the connection's raw value and can be a URL.
- Decryption deletes the raw request headers and query from `$.request`.
- No other answer value is known to have been logged.

### Flags, dependencies, and tests

- LaunchDarkly: no `app_formsg` flag exists. Every user can use FormSG.
- Toolbox: For-each reads the table `inputSource` `FORMSG_TABLE`. If-then and only-continue-if drive `mrfSubmission` gating.
- Ownself Gather accepts FormSG-created cases past its loop guard.
- Decryption removes OTP-verified emails from the email suppression list (`models/email-suppression-entry`). A failure there is logged and ignored.
- AI Builder: `create_pipe` with `form_url` creates MRF stage steps (`services/mcp/create-flow-with-steps.ts`). `execute_step` always tests with mock data (`services/mcp/execute-step.ts`). It tests every stage in order and stops at the first failure (`services/test-mrf-steps.ts`).
- No failure is known to happen only against the real FormSG.
- Business-critical tests:
  - `__tests__/business-rules.critical.test.ts`: rule 1, untrusted attachment URLs are rejected. Rule 2, dots in field IDs become underscores. Rule 3, decryption flags a later stage as a sub-trigger with its stage id. Rule 5, NRIC filter modes keep working until the team removes the feature.
  - `__tests__/business-rules.critical.itest.ts`: rule 3, a later-stage MRF webhook never creates a new execution. Rule 4, a rejected MRF stage jumps to its own reject branch.
  - `__tests__/auth/decrypt-form-response.contract.critical.test.ts`: payload changes stay backward compatible.
  - `__tests__/actions/mrf-submission.critical.itest.ts`: MRF gating rules A, B and C.
  - Frontend `components/ChooseConnectionSubstep/index.critical.test.tsx`: reconnect works only on the MRF trigger.

### Dynamic data

None.

## Actions

### mrfSubmission

- Hidden. One step per later MRF stage. `parameters.mrf` holds `defaultStepName`, `formWorkflowStepId`, `fields`, `type` and `approvalField`. All but `approvalField` are required (`common/types.ts`).
- `fields` accumulates the `edit` ids of every stage up to this one. The variable picker hides all other fields (`common/get-data-out-metadata.ts`).
- Keep the `workflow_type` enum in `mrfWorkflowDataSchema` equal to `type` in `parsedMrfWorkflowStepSchema`.
- A later-stage webhook does not start an execution. `services/sub-trigger.ts` finds the execution by `submissionId` and inserts this step's execution step with the payload as `dataOut`.
- The handler then enqueues a job for this step. The job makes no outbound call.
- The job pauses unless the previous non-reject step succeeded, or an enclosing if-then skipped it (`hasExecutionReachedMe`). It also pauses until the stage's webhook has arrived.
- A top-level only-continue-if with a false condition succeeds but still pauses the job.
- Whichever arrives second resumes the execution. The worker marks the execution step `success` under a row lock, then enqueues the next step. A job that finds `success` enqueues nothing.
- If that enqueue fails, the job fails without retry and the execution stalls. The next step never runs twice.
- Approval stage: `APPROVED` continues. Any other `status`, including none, jumps to the first step with `config.approval.stepId` equal to this step. With no such step, the execution stops.
- Output is the stage payload, with the same paths as the trigger.
- Duplicate delivery: the first payload stays, and Plumber logs `event: sub-trigger-execution-step-already-exists`. The handler still enqueues another job for this step. That job enqueues nothing once the step is `success`.
- A stage arriving for a submission with no live execution is dropped with `event: sub-trigger-no-execution`. This includes submissions made while the pipe was unpublished. This is intended.
- A respondent cannot resubmit a stage. Plumber keeps the first payload on purpose. Resubmission may be supported later. Its shape is not decided.
- FormSG can deliver a retry of an earlier stage after a later stage's delivery (SDK README).
- On an unpublished pipe, a later-stage delivery is stored as a trigger test execution instead (`controllers/webhooks/handler.ts`).
- Testing shows the trigger's mock data as is. A real test payload shows only once it reached this stage. Otherwise the step shows no data.

## Triggers

### newSubmission

- Webhook trigger. The webhook URL is hidden. Plumber registers it on the form per step (`connectionRegistrationType: 'per-step'`).
- `verifyWebhook` (`auth/decrypt-form-response.ts`) checks the `X-FormSG-Signature` header, then decrypts with the form secret key.
- Version 3 and above use `cryptoV3`. Lower versions use `crypto`. A failed decryption returns 401.
- V4 restores optional fields that the payload left out, in schema order. For an MRF stage it restores only fields reached so far. An MRF-mode form with no workflow counts as single-respondent, and also gets its section headers back.
- Missing question titles fall back to `Question N` when the schema fetch fails. That happens when the form is not public, which is rare at submission time. This is the accepted fallback.
- V4 payloads carry `formFields` with every question title. Plumber does not read it and fetches the schema instead (PRU-79).
- Attachments are downloaded only when the pipe has a file-processing action (`hasFileProcessingActions`). Otherwise `answer` keeps the filename. `fields.<fieldId>.filename` always keeps it. With downloads on, a field with no decrypted file gets an empty `answer`.
- `internalId` is the `submissionId`. A published pipe drops a duplicate `submissionId` (`services/helpers/should-trigger-proceed.ts`). FormSG calls twice for payment forms, so this matters.
- IMPORTANT: the dedupe is check-then-insert. Its `pg_try_advisory_xact_lock` runs outside a transaction, so Postgres releases it at once. `executions` has no unique constraint on `(flow_id, internal_id)`. Two concurrent deliveries of one submission can both create executions.
- Retry: a FormSG re-delivery repeats decryption, attachment downloads, S3 uploads to the same keys and email whitelisting. Then the duplicate check stops it.
- Test executions are not deduplicated. Each delivery to an unpublished pipe creates a test execution.
- Testing the step:
  - It uses the last real test submission for the same form, or mock data. `preferMock` forces mock data.
  - It fetches the form schema. Mock data also calls `GET /v3/forms/:formId/sample-submission`. It swaps in the acting user's email and a sample attachment (`get-mock-data.ts`).
  - For an MRF form with a workflow, it syncs stage steps (`create-mrf-steps.ts`). The sync assumes FormSG only appends new stages.
  - A removed stage deletes its step and every step before the next stage step.
  - A stage that loses its approval field deletes its reject-branch steps.
  - New stages are inserted after the existing ones. Later reject-branch steps then point at the last new stage if it has an approval field. Otherwise they are deleted.
  - For any other form, it deletes every stage step and reject-branch step and resets the trigger's parameters to `{}`.
  - IMPORTANT: the sync commits before mock data is generated. A later test failure leaves the step changes in place.
- Testing sends nothing to respondents.
- The NRIC filter is hidden from AI Builder. NRIC filtering is meant to be removed, pending a team decision. The code marks verified-NRIC filtering deprecated for new pipes (`auth/decrypt-form-response.ts`). Until then, keep it working for existing pipes.

## Unresolved

- Unknown: FormSG's production API rate limit. Owner: FormSG team.
- PRU-78: testing the trigger wipes `nricFilter`. Both MRF sync and `removeMrfSteps` replace the trigger's parameters. Published pipes may send unfiltered NRICs.
- PRU-79: read question titles from v4 `formFields` instead of fetching the form schema.
- PRU-80: the duplicate-submission check has no working lock. See newSubmission.
