# Ownself Gather

User guide: <https://guide.plumber.gov.sg/user-guides/actions/ownself-gather>

API docs:

- CMS app user API: <https://gather.gov.sg/cms/api/swagger/app-user/>
- CMS app admin API: <https://gather.gov.sg/cms/api/swagger/app-admin/>
- File API: <https://gather.gov.sg/file/api/swagger/>

App key: `gathersg`. Read [Ownself Gather](https://app.notion.com/p/opengov/Ownself-Gather-28c77dbba7888048bdf9c2faf6e7abea) first. The page is current.

## App

A pipe creates, reads, updates, and tags cases in Ownself Gather. The trigger starts a pipe from an instant workflow webhook.

### Rules

- Keep every saved parameter key and output path listed under "Breaking changes". Saved pipes and later steps reference them by name, so a rename breaks running pipes.
- Do not send an empty list for an attachment field. It deletes the case's existing attachments.
- Do not route attachment uploads through `$.http`. The File API needs a different base URL and Bearer auth.
- Keep the infinite-loop guard in `auth/schema.ts` as strict as it is. Without it, an updateCase step re-triggers its own pipe on every run. Add a new exception only together with a test in `business-rules.critical.test.ts`.
- Do not change the encryption code to match its comment. The code is correct.
- Do not add a lock for concurrent attachment appends. Dropped files are a product decision.
- Do not merge the two `processFields` functions. Their outputs differ (see "Breaking changes").

### Breaking changes

These are stored in saved pipes or referenced by later steps. Changing one breaks running pipes.

- Parameter keys: `caseUuid`, `caseType`, `caseStatus`, `caseFields`, `attachmentFields`, `tagOrUntag`, `tagValue`, `encryptionKey`.
- Row keys: `caseFields[].field`, `fieldType`, and `value`. `attachmentFields[].field`, `replaceExisting`, and `attachments`.
- The key `caseUuid` also holds a case ref. Its name stays.
- Output paths: `data.fields.<name>`, `data.attachments[].s3Id`, `data.caseRef`, `data.uuid`, `traceId`.
- Field names outside `[a-zA-Z0-9-_ ]` are hex-encoded with the prefix `__HEX_ENCODED__`. Variables point at the encoded names.
- The trigger turns a primitive array into an object with numeric keys plus `_array` (`auth/decrypt-response.ts`). getCaseDetails does not (`common/utils.ts`).

### Auth and hosts

- CMS calls go to `https://gather.gov.sg/cms/api` with the API key in `x-api-key` (`common/add-auth-header.ts`).
- Uploads go to `https://gather.gov.sg/file/api/upload` with a Bearer token from the CMS API (`common/attachment.ts`).
- Staging and dev call the same hosts. `dev:sample-env` has no real API key, so those calls fail authentication.
- The connection is user-added. The user sets a label and an API key (`auth/`).
- Verification posts `/cases/search` with page 1 and size 0. 401 means an invalid key. 403 means missing permission.
- The API key expires. In a run, a 401 with code `UNAUTHENTICATED` is `kind: config`. A 401 without that code is `kind: internal`.
- The user creates a new key in Ownself Gather and edits the connection. Every pipe using it updates and stays published.

### Limits

- The action queue groups jobs by `connectionId` and runs one job every 3750 ms (`queue/index.ts`). That is 80 per 5 minutes.
- Gather imposes a rate limit of 100 HTTP requests per 5 minutes. The queue dequeues below that rate to avoid hitting it.
- The queue counts jobs, not requests. One job can make several Gather calls (case ref search, case read, upload token, one per file, PATCH).
- Any job that makes two or more calls can exceed 100 requests at 80 jobs. Gather then returns 429.
- createCase always makes two (case type read, create). updateCase and tagOrUntagCase make two with a case ref. Attachments add more.
- A queued job waits. Gather is not called yet, and the step does not fail. `isQueueDelayable` is false.
- A Gather HTTP 429 is a separate limit. It maps to `kind: internal` and the `HttpError` cause is retried.
- A `Retry-After` up to 12 hours sets the wait. A longer one fails the step at once with `UnrecoverableError` (`helpers/actions/handle-failed-step-and-throw.ts`).
- With no usable `Retry-After`, only 429 and 504 retry, after the default delay (`errors/http.ts`). Other 5xx responses fail the step at once.
- Each attempt logs `event: action-job-failed` with `willRetry: true` until attempts run out.
- A 429 means Gather rejected that request. The retry is the first successful create, PATCH, or tag.
- A network failure retries only when its message contains `ETIMEDOUT` or `ECONNRESET`. Other timeouts fail the step at once.
- Plumber assumes a retried 504 or network failure did not land. This is the team's practice, not a Gather guarantee.
- If a retried create did land, the retry creates a second case.
- 20 MB per file is Plumber's shared limit (`packages/shared/src/attachments.ts`).
- Plumber rejects more than 10 files per field before uploading, matching Gather's File API. A Gather field can set a lower maximum, which returns 422.

### Errors

Every action maps an `HttpError` through `throwGatherSGStepError` (`common/throw-errors.ts`). getCaseDetails maps a missing case and attachment downloads itself (see getCaseDetails).

| Response | User sees | `kind` |
| --- | --- | --- |
| 400 `RESOURCE_NOT_FOUND` | Check the case status | config |
| 401 `UNAUTHENTICATED` | Gather's message | config |
| 400 `Field is not eligible to upload.` | Gather's message | config |
| 403 `UNAUTHORIZED` | Insufficient permissions | config |
| 404 `RESOURCE_NOT_FOUND` | Check the case uuid | config |
| 422 `INVALID_INPUT` | Names the invalid or missing fields | config |
| Other 4xx, including 429 | Gather's message, or `Ownself Gather returned HTTP <status>` | internal |
| 5xx or network error | Same as above | third-party |

An invalid parameter fails Zod parsing before any request, as `kind: config`. An unexpected response body is `kind: internal`.

### Data and logging

- Case fields can hold NRIC and other respondent data. getCaseDetails outputs the whole case, including `createdBy` and `updatedBy` names and emails.
- Logs record ids, statuses, and error messages. They do not record field values.
- No field value is known to have been logged.
- Duplicating a pipe for a collaborator removes `encryptionKey` (`helpers/sanitize-collaborator-duplicated-step.ts`).

### Flags, dependencies, and tests

- LaunchDarkly flag `app_gathersg` hides the app in the add-step modal when false. The code default is shown.
- FormSG: a Checkbox field takes only a FormSG checkbox variable. FormSG-created cases pass the loop guard.
- Business-critical rules, pinned by `__tests__/business-rules.critical.test.ts`:
  1. The trigger rejects a payload with no user email, except the FormSG and inbound-email cases.
  2. updateCase never PATCHes an empty list onto an attachment field.
  3. updateCase append mode keeps the case's existing files.

### Dynamic data

Handlers live in `dynamic-data/`.

- `getCaseTypes` pages through `/admin/caseTypes` 50 at a time. The option value is the case type uuid.
- `getCaseStatuses` reads `/admin/caseStatuses`. The option value is the status name.
- `getCaseFields` reads the case type when `caseType` is set (createCase).
- Otherwise `getCaseFields` and `getCaseAttachmentFields` resolve the case uuid from earlier steps' test-run output. A case ref is searched first.
- Typing in the case uuid field is disabled for that reason. This is intended. A pasted value still works.
- Table and attachment fields are left out of `getCaseFields`.

## Actions

### updateCase

- Updates a case by case uuid or case ref (`common/case-identifier.ts`).
- A case uuid is 22 alphanumeric characters, not an RFC 4122 UUID. A case ref matches `######-#####`, for example `261007-00001`.
- A case ref is searched and must match exactly one case. Zero or several matches are `kind: config`.
- Checkbox values must be a FormSG checkbox variable. Dropdown values are sent as string arrays. Radio values are sent as strings.
- Table fields are not supported. Attachment fields use the `attachmentFields` argument.
- Output is `traceId` only. Later steps cannot read the updated case from this step.

Attachments (`actions/update-case/index.ts`):

- Files upload first, then one PATCH sets the case fields.
- Append mode reads the current file uuids, then PATCHes the full list. Gather has no append.
- When two runs append at the same time, one run's files can be dropped. That is a product decision.
- Replace mode sends only the new uuids. Existing files on that field are removed.
- A row whose variable resolved to no file is dropped.
- A retry reruns the whole action. It resolves the case, uploads every file again with a new token, re-reads existing uuids, and PATCHes once.
- If the failed attempt's PATCH never landed, its uploads are never attached. The case ends with one copy of each file.
- If that PATCH landed but Plumber saw a retried 504 or network failure, append mode re-reads those uuids. The case ends with two copies of each new file.

### createCase

- Creates a case. The case type dropdown stores a uuid. The request sends the case type name.
- Output keys are `data.caseRef` and `data.uuid`.
- Field types follow updateCase. An invalid email fails as `kind: config` before the request.
- There is no attachment argument on purpose. An upload needs a case uuid or case ref, which create does not have yet.
- A 429 does not leave a case behind.

### getCaseDetails

- Reads one case. Output includes `traceId`, `data.fields`, and `data.attachments`.
- Field names are hex-encoded. Arrays are left as arrays.
- Attachments are copied to S3. Each file must be 20 MB or smaller.
- A 401 or 403 on download is `kind: config`. A missing case is `kind: config` with `Invalid case uuid: ...`.
- A retry downloads every attachment again to the same S3 key.

### tagOrUntagCase

- Posts `/cases/:caseUuid/tag` or `/untag` with one tag string. Output is `traceId` only.
- A 429 means the tag was not applied.
- Tagging a case that already has the tag succeeds and leaves one copy. A retried tag does not duplicate it.

## Triggers

### newInstantWorkflow

- Webhook trigger. It does not use the connection. The user pastes the webhook URL into the instant workflow.
- Check step reuses the last test execution. Without a real webhook first, it pushes an empty item.

Signature and encryption (`auth/decrypt-response.ts`):

- The signature covers `${webhookUrl}.${app}.${timestamp}` and is checked with `appConfig.gathersg.publicKey`.
- A change to the webhook URL's domain or path fails every signature check.
- A failed check logs `event: gathersg-decrypt-response-failed`. The webhook handler returns 401 to Gather and starts no run. The user sees no error.
- A payload with neither `updatedAt` nor `createdAt` gets an empty `internalId`. The handler also rejects it with 401 (`controllers/webhooks/handler.ts`).
- The encryption key is optional and hidden from AI Builder.
- It must be 12 to 20 characters, with a number, an uppercase letter, a special character, and no leading or trailing space. Check step validates it.
- Plumber decrypts the body when the payload is encrypted and the key is set. Deployed pipes may set it.
- The comment in `decrypt-response.ts` says local tunnels only. That comment is narrower than the code.

Infinite-loop guard (`auth/schema.ts`):

- A payload with no user email in `updatedBy` or `createdBy` is rejected. This stops an updateCase step from re-triggering its own pipe.
- Two exceptions pass: a FormSG-created case with `formsg.formId` and `submissionId`, and the inbound-email sentinel `createdBy`.
- A rejection logs `event: ownself-gather-potential-infinite-loop`, then `gathersg-decrypt-response-failed`, and returns 401.

Output:

- Field names use the same hex-encoding as getCaseDetails. Primitive arrays become objects (see "Breaking changes").
- `internalId` is `uuid-updatedAt`, or `uuid-createdAt` when `updatedAt` is absent.

## Unresolved

None.
