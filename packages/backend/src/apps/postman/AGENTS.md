# Email by Postman

User guide: <https://guide.plumber.gov.sg/user-guides/actions/postman>

API docs:

- Postman v1 send email API, attachment file types: <https://postman-v1.guides.gov.sg/email-api-guide/programmatic-email-api/send-email-api/attachments#list-of-supported-attachment-file-types>
- SES error messages: <https://docs.aws.amazon.com/ses/latest/dg/troubleshoot-error-messages.html>
- SES blocked attachment types: <https://docs.aws.amazon.com/ses/latest/dg/attachments.html>
- HTML allowlist source: postmangovsg `shared/src/templating/xss-options.ts` (`helpers/sanitize-email-html.ts`).

- Read first: Plumber x Postman SES design doc: <https://app.notion.com/p/opengov/Plumber-x-Postman-SES-30377dbba78880e0a1b7dd1a96b8a66c>. Its flag names predate the code. Trust `helpers/ses-email-helper.ts`.
- Postman retriable errors: <https://app.notion.com/p/opengov/Postman-SMS-Email-Retriable-Errors-20377dbba78880cfa26bf291aaa785fe>
- The team plans to deprecate the Postman email API in favour of SES.

App key: `postman`.

## App

Each sendTransactionalEmail step sends one email to each recipient, or one email to all recipients. The app has one action and no triggers. It sends through Postman or through Amazon SES, chosen per run by LaunchDarkly. The step records acceptance, not delivery.

### Rules

- Keep every saved parameter key and output path listed under "Breaking changes". Saved pipes and later steps reference them by name.
- A real run always sends to the configured recipients. A test run sends to the test runner unless the user picks "Emails entered as recipients/CC" (`actions/send-transactional-email/index.ts`).
- CC recipients receive every email sent to a To recipient, retries included. This keeps a copy for audit (`__tests__/actions/send-transactional-email.critical.test.ts`).
- Combined mode splits To recipients into batches of 50 minus the unsuppressed CC count. SES rejects a message with more than 50 destinations (`common/email-helper.ts`).
- Postman takes one recipient per call. Combined mode on the Postman route falls back to one email per recipient. Do not fail the step instead.
- Resolve the transport once per attempt, from that attempt's To recipients and the configured attachments. Stripping attachments must not flip the transport (`resolveSesRouting` in `common/email-helper.ts`).
- Sanitize HTML on the SES route with `sanitizeEmailHtml`. Postman sanitizes server-side, and SES sends the body verbatim.
- Collapse whitespace in `subject` and `senderName`. A newline there allows header injection (`common/parameters.ts`).
- Load attachments only through `headObjectFromS3Id` with the pipe's `flowId`. This stops a step reading another pipe's files (`common/parameters-helper.ts`).
- Keep `dataOutSchema` accepting every address `transactionalEmailSchema` accepts. Otherwise a partial retry resends to every recipient (`common/data-out-validator.ts`).
- A table variable over its limit fails the step. Never drop the table to make the email fit (`__tests__/actions/send-transactional-email-table-variables.critical.test.ts`).
- Never schedule a step retry for an SES network error. SES may accept an email before the connection resets (`common/throw-errors.ts`).
- The SDK's own retry, or another group's retriable failure, can still resend that email (`collectResults` in `common/email-helper.ts`).
- Test runs never strip attachments on their own. The previous check-step error would otherwise toggle them on each click (`common/parameters-helper.ts`).
- IMPORTANT: wrap attachment bytes without copying in `sendViaPostman`. Sends run in parallel, so a copy multiplies memory by the recipient count.
- Two functions named `sendEmail` exist. The action's `sendEmail` sends the user's step. `helpers/send-email.ts` sends Plumber's own notices from `Plumber <fromAddress>`, with no queue, `$.http` or attachments.
- Two functions named `getSendMode` exist. The backend one (`common/log-send-mode-change.ts`) falls back to `combined` for an invalid value. The frontend one (`packages/frontend/src/helpers/postman-send-mode.ts`) returns any string as is.

### Breaking changes

- Parameter keys: `subject`, `body`, `destinationEmail`, `sendMode`, `destinationEmailCc`, `senderName`, `replyTo`, `attachments`.
- `sendMode` is `combined` or `individual`. The step transformer adds `individual` to v1 steps that lack the key. A v2 step without the key sends as `combined` (`common/transform-step-parameters.ts`).
- Output paths: `status[]`, `recipient[]`, `subject`, `body`, `from`, `reply_to`, `cc[]`, `sendMode`.
- `status[i]` belongs to `recipient[i]`. Partial retries depend on this order (`collectResults` in `common/email-helper.ts`).
- Status values: `ACCEPTED`, `BLACKLISTED`, `RATE-LIMITED`, `INVALID-ATTACHMENT`, `ATTACHMENT-SIZE-EXCEEDED`, `INTERMITTENT-ERROR`, `ERROR`.
- `recipient` is lowercased and deduplicated. `cc` lists the configured CCs, suppressed ones included.
- Output `sendMode` is how the email went out. It is `combined` only on the SES route with combined mode in effect.
- The step writes output only when at least one recipient is `ACCEPTED`.
- A failed partial retry still writes output when an earlier attempt was accepted. If the retry itself accepted no one, that output lacks `body`, `subject`, `from`, `reply_to` and `cc` (`collectResults` in `common/email-helper.ts`).
- On the SES route, output `body` is the body before sanitization (`sendViaSes`).
- A retry strips every attachment when the previous error name is `Password-protected attachment(s)` or `Unsupported attachment file type` (`common/parameters-helper.ts`).
- `Unsupported attachment file type` is a legacy name. Older executions used it for password-protected files too.
- A partial retry also strips them when the previous button text is `Resend to blacklisted recipients without attachments`.
- The frontend matches the error name to show "Retry without attachments" (`packages/frontend/src/components/ExecutionStep/hooks/useExecutionStepStatus.ts`).
- Analytics `resource_parameter` is `none` (`packages/backend-analytics/data/action-catalog.csv`).

### Auth and hosts

- No user connection. Every run uses Plumber's own credentials.
- Postman: `POST https://api.postman.gov.sg/v1/transactional/email/send` as multipart form data (`index.ts`, `common/email-helper.ts`).
- The header is `Authorization: Bearer <POSTMAN_API_KEY>`. The sender is `<senderName> <POSTMAN_FROM_ADDRESS>`, default `info@plumber.gov.sg` (`config/app/core.ts`).
- Postman requests set `disable_tracking: true`.
- `$.http` sets no timeout and no `requestErrorHandler`.
- SES: `SESv2Client` in `SES_REGION`, assuming `SES_ROLE_ARN` with external id `plumber-ses-access` (`helpers/ses-email-helper.ts`). The sender is `SES_FROM_ADDRESS`. `SES_CONFIGURATION_SET` is optional.
- SES messages carry `X-Plumber-Transport: ses`. Postman messages carry no such header.
- Plumber's login OTP and system notices use the same `POSTMAN_API_KEY` on the Postman route (`helpers/send-email.ts`).
- Staging sends real email. The Postman host is hard-coded.

### Limits

- The `{app-actions-postman}` queue limiter allows `POSTMAN_RATE_LIMIT` jobs per second, default 169 (`queue/index.ts`, `config/app/core.ts`). Postman chose 169 to fit Plumber's sends beside its other load.
- The limiter counts jobs, not HTTP requests.
- Each step sends at most 3 SES messages with attachments at a time (`SES_RAW_SEND_CONCURRENCY`).
- Each worker runs 3 jobs at a time (`config/workers.ts`).
- `isQueueDelayable` is true. A `RATE-LIMITED` result pauses the whole queue for 3 seconds, for every pipe (`helpers/actions/handle-failed-step-and-throw.ts`).
- The pause ignores `Retry-After`. The team assumes a fixed pause is right for both routes. If SES needs longer, throttled sends keep retrying.
- Attempts are capped at `MAX_JOB_ATTEMPTS`, default 10.
- Attachments: at most 50 entries, at save and at run time, counted before repeats and empty values are dropped (`MAX_EMAIL_ATTACHMENT_COUNT`).
- Each saved attachment entry holds at most 2,048 characters (`common/parameters.ts`).
- Postman accepts at most 10 files (`POSTMAN_MAX_ATTACHMENT_COUNT`).
- Attachments total at most 20 MB (`MAX_TOTAL_ATTACHMENT_SIZE_MB` in `@plumber/shared`). An attachment with an unknown size counts as too large.
- The 10-file and 20 MB checks count only files that pass the extension check (`common/parameters-helper.ts`).
- An SES email with attachments totals at most 30 MB after encoding, including body, tables and To and Cc headers (`SES_MAX_EMAIL_SIZE_MB`).
- File types: Postman uses the allowlist `POSTMAN_ACCEPTED_EXTENSIONS`. SES uses the blocklist `SES_BLOCKED_EXTENSIONS`.
- The extension is the lowercased text after the last dot. A name without a dot is its own extension, so SES blocks a file named `exe`.
- CC recipients: at most 49 (`common/parameters.ts`).
- `senderName` is cut to fit 255 characters with ` <POSTMAN_FROM_ADDRESS>` appended. Postman caps the `from` field at 255.
- Table variables: each table allows 100 selected columns and 500 rows. All tables share 10 MB of HTML per step (`@plumber/shared`).

### Errors

`common/throw-errors.ts` maps each recipient's failure to a status. `collectResults` in `common/email-helper.ts` keeps the highest-priority one, and the step throws for it. Priority: `RATE-LIMITED`, `INVALID-ATTACHMENT`, `ATTACHMENT-SIZE-EXCEEDED`, `INTERMITTENT-ERROR`, `ERROR`, `BLACKLISTED`.

| Cause | User sees | `kind` | Retried |
| --- | --- | --- | --- |
| Zod parameter failure | First Zod message | config | No |
| Table over limit | Tables in this email are too large | config | No |
| Attachments over 20 MB before sending | Total attachment size exceeded | config | No |
| Over 10 attachments on the Postman route | Too many attachments | internal | No |
| Postman `rate_limit`, SES 429 or throttling | The error details | internal | Yes, queue delay |
| Postman 500, 502, 504, 520, 524, or SES 5xx | The error details | third-party | Yes, step delay |
| Postman 503 | Something went wrong | third-party | Only with `Retry-After` (PRU-83) |
| Postman `socket hang up` | Retrying socket hang up | third-party | Yes, step delay |
| Postman `invalid_template` with "attachments" | Password-protected attachment(s) | config | No |
| Postman `attachment_limit`, SES size errors | Total attachment size exceeded, or Email size exceeded | config | No |
| Postman `invalid_template` with "blacklisted", SES suppression | Blacklisted recipient email, or Blacklisted CC email | config | No |
| Unsupported file type only | Invalid attachment(s) | config | No |
| Malware scan rejects a manual upload | The scan message | config, internal or third-party | No |
| Anything else | Something went wrong | See below | See below |

- "Something went wrong" is `third-party` for a 5xx or network error, else `internal`.
- Its cause decides the retry. Any cause other than an `HttpError` fails at once.
- For an `HttpError` cause, `Retry-After` decides first. A wait up to 12 hours retries, and a longer one fails (`errors/http.ts`).
- Without `Retry-After`, 429, 504, `ETIMEDOUT` or `ECONNRESET` retry with a step delay. A Postman 429 without `rate_limit` takes this path.
- Postman password, `attachment_limit` and non-partial blacklist errors keep their `HttpError` cause. A `Retry-After` retries them despite the No above.
- The scan kinds are config for threats or unsupported files, internal for pending or missing results, third-party for failures (`helpers/s3.ts`).
- A blacklist failure becomes a `PartialStepError` when a recipient was accepted or a file was unsupported. A real run then marks the step successful and continues (`services/action.ts`).
- A partial blacklist failure with blacklisted To recipients shows "Resend to blacklisted recipients". A CC-only blacklist shows no button.
- A send that fails with `ERROR` while a file was unsupported shows Invalid attachment(s). A real run marks it successful even when no email went out. A test run fails.
- A Postman `socket hang up` retries before unsupported-file handling applies.
- Each failed attempt logs `event: action-job-failed` with `kind` and `willRetry` (`workers/helpers/handle-failed-job.ts`). A queue rate-limit requeue skips that log.

### Data and logging

- `destinationEmail`, `destinationEmailCc`, `replyTo`, `subject`, `body` and attachment filenames are PII. The body can carry respondent data from earlier steps.
- The step output stores the full body and subject.
- `event: postman-step-ses-email-sent` logs the subject, sender, To and CC addresses. The SES rollout is done, so remove it (PRU-85).
- `event: postman-step-ses-email-failed` logs recipient addresses.
- `event: system-ses-email-sent` logs the subject and recipient of Plumber's own notices. `event: ses-email-failed` logs the recipient (`helpers/ses-email-helper.ts`).
- `event: postman-step-blacklisted-recipient` logs each blacklisted address, but only when the blacklist error wins the priority.
- `Invalid attachments` logs attachment filenames. `Error sending blacklist email` logs blacklisted addresses.
- The blacklist step error lists the addresses in its solution. `services/action.ts` logs it as `Action error`.
- A non-S3 attachment value becomes the step error name. `Action error` logs it (`common/parameters.ts`).
- `event: pre-send-suppression-check` logs counts only.
- `event: postman-step-send-mode-changed` records a saved send-mode change for analytics (`common/log-send-mode-change.ts`).
- No answer value is known to have been logged by mistake. Treat computed subjects and attachment validation messages as respondent data.

### Flags, dependencies, and tests

- `ses_enabled`: per recipient, default false. SES is used only when it is true for every To recipient of the attempt. CCs are not checked (`common/email-helper.ts`). Production turns it on for every recipient. Plumber's own notices use it too.
- `ses_attachments_enabled`: per recipient, default false. A step with configured attachments also needs it true for every To recipient. Production turns it on for every recipient.
- So production sends every email through SES. Both flags default to false, so an offline LaunchDarkly client routes through Postman (`helpers/launch-darkly.ts`).
- A partial retry can change route when its remaining To recipients change.
- `ses_combined_send_enabled`: kill switch for combined mode, keyed by the `$.user` email. It defaults to true, so an offline client keeps combined mode on. The frontend mirrors it.
- No `app_postman` flag exists. Every user can use the app.
- Blacklist and unsupported-attachment notices go to the pipe owner through `helpers/send-email.ts`. Blacklist notices CC only the collaborator roles chosen in the pipe's notification settings (`helpers/get-notification-cc-recipients.ts`).
- Blacklist notices skip an address already notified this week, per pipe (`common/send-blacklist-email.ts`).
- The SES route drops addresses in `EmailSuppressionEntry` before sending. Postman checks its own blacklist.
- On an active pipe, FormSG downloads attachments only when a step has a nonempty `attachments` array (`doesFileProcessing`). An inactive pipe always downloads them (`models/flow/index.ts`).
- `graphql/mutations/delete-uploaded-file.ts` removes a deleted upload from every postman step in the pipe.
- For-each marks an iteration `partial-success` when a step succeeded with error details (`workers/helpers/for-each-status-manager.ts`).
- AI Builder `execute_step` passes only `preferMock`, so its test sends go to the acting user (`services/mcp/execute-step.ts`).
- Business-critical tests:
  - `__tests__/business-rules.critical.test.ts`: real and test-run recipients, partial retries, saved send mode, stable transport, same-pipe attachments, whitespace collapsing, and test runs keeping attachments.
  - `__tests__/actions/send-transactional-email.critical.test.ts`: CC recipients in combined mode and batch size.
  - `__tests__/actions/send-transactional-email-table-variables.critical.test.ts`: table limits fail the step.

### Dynamic data

None.

## Actions

### sendTransactionalEmail

- `destinationEmail` takes a comma-separated list. An empty list with valid inputs sends nothing. The step then succeeds with no output, so the execution continues. This is intended.
- Validation, attachment checks and CC suppression still run for an empty list, and can fail the step.
- A missing or empty `replyTo` defaults to the pipe owner's email, not the editing user's (`getDefaultReplyTo`). This is intended.
- A `replyTo` of only whitespace leaves Reply-To unset. The field description "your email address" is a copy bug (PRU-82).
- An empty paragraph in the body gets a non-breaking space, so blank lines keep their height. Old-editor newlines become `<br>`.
- A table variable renders only in `body`. In any other field it becomes empty and logs `event: table-variable-unsupported-field`.
- Attachments come from S3 ids. Repeats and empty values are dropped.
- An unsupported file is removed and the rest of the email still sends.
- On a real run, only the owner gets an "Unsupported attachment(s)" notice. Partial retries and attachment-free retries skip it (`common/send-invalid-attachments-email.ts`).
- A failed unsupported-attachment notice fails the step, even after the email went out.
- That notice's "Form Submission ID" is the first S3 key segment. The text assumes FormSG attachments.
- A test run sends no notices and never does a partial retry.
- Retry: each attempt reads the last execution step of the same execution and iteration (`getLastExecutionStep`).
- When that step has valid output and error details, the attempt sends only to recipients not yet `ACCEPTED`. CCs receive the email again.
- Otherwise the attempt sends to every recipient again. A crash before `services/action.ts` saves the step loses its acceptances.
- Plumber assumes a failed attempt sent nothing to that recipient. A Postman 5xx, 524, socket hang up or `ECONNRESET` can arrive after Postman accepted it. The retry then sends a second email.
- On the SES route, a combined batch succeeds or fails as one unit.
- Neither route sends an idempotency key.

## Triggers

None.

## Unresolved

- Unknown: Postman's and SES's rate limits.
- PRU-84: small cleanups in the error text, sender-name cut and dead attachment branch.
