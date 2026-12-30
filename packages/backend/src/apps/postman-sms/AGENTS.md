# SMS by Postman

User guide: <https://guide.plumber.gov.sg/user-guides/actions/sms-by-postman>. Read its setup steps first. They list Plumber's IPs.

API docs:

- Postman v2 single send: <https://postman-v2.guides.gov.sg/technical-users-api/api-reference/post-single-send>
- Postman v2 API errors: <https://postman-v2.guides.gov.sg/technical-users-api/api-reference/api-errors>
- Postman v2 rate limits: <https://postman-v2.guides.gov.sg/general-notes-for-api-users/rate-limits>
- Both API pages list the IP error code wrong. See "Auth and hosts".

App key: `postman-sms`.

## App

Each sendSms step sends one SMS under the gov.sg sender ID through a Postman campaign. A pipe can hold several sendSms steps. The app has one action and no triggers. The step records that Postman accepted the message. It does not check delivery.

### Rules

- Keep every saved parameter key and output path listed under "Breaking changes". Saved pipes and later steps reference them by name.
- Do not add template variable inputs to sendSms. Plumber cannot read a campaign's template before the first send, so it requires a `{{body}}`-only template (`actions/send-sms/index.ts`). Postman itself supports other variables and languages.
- Keep 429 delays at `delayType: 'step'`. A group delay would pause the whole campaign and waste its throughput (`common/request-error-handler.ts`).
- Do not derive the Postman environment from anything but the API key prefix. `key_live_` means prod and `key_test_` means test (`common/get-postman-env.ts`).
- Keep `replaceInvalidCharacters` in sync with Postman's SmartEncodingMap. Postman does not accept the replaced characters (`helpers/replace-invalid-characters.ts`).
- Plumber strips the leading `+` from the recipient on purpose. Postman expects the country code without `+`.

### Breaking changes

- Parameter keys: `recipient`, `message`.
- Connection keys: `screenName`, `campaignId`, `apiKey`.
- Output paths: `message.id`, `message.createdAt`.
- Request body: `values` holds only `body`, and `language` is `english`. Every campaign template set up for Plumber expects this shape.
- When the response fails schema parsing, the output is `createdAt` at the top level, with no `message` object (`actions/send-sms/index.ts`). Later steps that read `message.id` get nothing. This is intended. Failing the step would retry and send a second SMS.
- The example in `get-data-out-metadata.ts` omits the `message` wrapper. The metadata keys are correct.

### Auth and hosts

- The connection is user-added. The user sets a label, a campaign ID and an API key (`auth/index.ts`).
- The label is required and capped at 128 characters (`helpers/app-auth-schema.ts`). The campaign ID and API key are trimmed and capped at 50 (`auth/schema.ts`).
- The user can edit the connection to replace the API key (`supportsConnectionEdit` in `auth/index.ts`).
- The user sets up a campaign in Postman with a `{{body}}`-only template. They whitelist Plumber's IPs in the campaign settings before Postman issues an API key.
- `beforeRequest` picks the host from the API key prefix (`common/before-request.ts`). Prod is `https://postman.gov.sg/api/v2`. Test is `https://test.postman.gov.sg/api/v2`.
- An API key with neither prefix throws `Unsupported postman environment` before any request. In a run, that is `kind: internal`.
- The API key goes in `Authorization: Bearer <apiKey>`.
- API keys do not expire. The user rotates one by deleting it and generating a new one in campaign settings ([Postman FAQ](https://postman-v2.guides.gov.sg/technical-users-api/faqs-api#do-api-keys-expire)).
- Verification GETs `/campaigns/:campaignId/messages?limit=1` (`auth/is-still-verified.ts`). The response holds a past message, with its recipient and text. Plumber discards it.
- A test-key connection gets the label prefix `[TEST] ` on verify (`auth/verify-credentials.ts`). The edit form strips it again (`auth/get-editable-connection-label.ts`).
- A non-whitelisted IP gets 400 `invalid_ip_address_used`. Postman's docs say 401 `invalid_ip_address_error`. The docs are wrong. Postman's backend defines `INVALID_IP_ADDRESS_ERROR = 'invalid_ip_address_used'` and maps it to 400 (`opengovsg/sgc-v2`, `shared/src/types/error.dto.ts`). Do not "fix" Plumber to match the docs.
- IMPORTANT: `isStillVerified` catches `HttpError`, but `$.http` runs `requestErrorHandler` first. That handler always throws a `StepError` or a `RetriableError`. So the 401 and IP branches in `is-still-verified.ts` never run outside unit tests. The user sees the `requestErrorHandler` message instead.
- Staging and dev call the same Postman hosts. The code does not restrict staging to `key_test_` keys. A live key in staging sends real SMS. `dev:sample-env` has no real key, so calls fail authentication.

### Limits

- The action queue groups jobs by `connectionId` (`queue/index.ts`). Each group runs at most `POSTMAN_SMS_QPS_LIMIT_PER_CAMPAIGN` jobs per second (`config/app-env-vars/postman-sms.ts`). The deployed value is in Parameter Store.
- The grouping assumes one connection per campaign. Two connections for the same campaign double the rate, and Postman can return 429. This is accepted, because the queue only has the connection ID.
- Connection verification also counts against the campaign's Postman limit. It does not go through the queue.
- A step with no `connectionId` gets no group and no rate limit.
- Each worker runs 3 jobs at a time (`config/workers.ts`).
- `isQueueDelayable` is false. An error never pauses the whole queue. The group rate limit applies separately.
- Each attempt makes at most one POST. A Zod failure makes none.
- Postman's default limit is 10 requests per second per campaign, shared across all its endpoints. Postman drops requests over the limit and does not queue them.
- A Postman 429 throws a `RetriableError` with a step delay and `kind: internal`. A parseable `Retry-After` sets the base delay. The default is 3 seconds. Backoff doubles it on each attempt and adds jitter (`helpers/backoff.ts`). No 12-hour cap applies on this path.
- Attempts are capped at `MAX_JOB_ATTEMPTS` (`helpers/default-job-configuration.ts`).
- Postman rejects a body over 1,000 characters (`actions/send-sms/schema.ts`). Confirmed in production on 2026-12-17. See sendSms for the gap.
- A failed attempt logs `event: action-job-failed` with the queue name, `kind` and `willRetry` (`workers/helpers/handle-failed-job.ts`).

### Errors

`common/request-error-handler.ts` maps every `HttpError`, including those from verification. "Retried" means the action job retries.

| Response | User sees | `kind` | Retried |
| --- | --- | --- | --- |
| 429 | Retrying HTTP 429 from Postman SMS | internal | Yes |
| 500, 502, 503, 520, 524 | Retrying HTTP `<status>` from Postman SMS | third-party | Yes |
| `ETIMEDOUT` in code or message | Retrying `<message>` from Postman SMS | third-party | Yes |
| Error code `parameter_invalid` | Campaign template was not set up correctly | config | No |
| Error code `invalid_api_key_provided` | Invalid Postman API key | config | No |
| Error code `invalid_ip_address_used` | Plumber's IPs are not whitelisted in your campaign | config | No |
| Other 5xx (e.g. 504) or network error | Error sending SMS | third-party | By `HttpError.getRetryInfo` |
| Other 4xx, or no status and not a network error | Error sending SMS | internal | By `HttpError.getRetryInfo` |

- The three `config` rows have no `cause`, so they fail at once (`helpers/actions/handle-failed-step-and-throw.ts`).
- The catch-all's solution is `HttpError.message`. That is Postman's response body as JSON, or the axios message when there is no body (`errors/http.ts`).
- Postman returns `parameter_invalid` for an invalid recipient, an unsupported language, missing template variables and a body over 1,000 characters. Plumber shows the template message for all of them.
- The catch-all keeps the `HttpError` as `cause`. `getRetryInfo` retries 504, a usable `Retry-After`, and `ETIMEDOUT` or `ECONNRESET` (`errors/http.ts`). A `Retry-After` over 12 hours fails at once.
- 403 covers archived campaigns and Postman role failures. Plumber cannot tell them apart, so it is `kind: internal`.
- An invalid parameter fails Zod parsing before any request, as `kind: config`. Invalid connection data is `kind: internal`.

### Data and logging

- `recipient` and `message` are PII. The message body can carry respondent data from earlier steps.
- `HttpError` stores the response body, status, method, URL path and origin (`errors/http.ts`). It does not store the request body or the `Authorization` header.
- Postman's documented error bodies hold only `code`, `message`, `type` and a trace `id`. They do not echo the recipient or the message.
- The catch-all copies Postman's response body into the step error. Connection verification logs that message and its stack (`graphql/queries/test-connection.ts`). An undocumented Postman error body would reach both.
- sendSms keeps only the message ID and creation time from the success body (`actions/send-sms/schema.ts`). The success body also returns the recipient and full message.
- The app's own log is `event: api-response-change` when the send response fails parsing. It records no recipient or message.
- No field value is known to have been logged.

### Flags, dependencies, and tests

- LaunchDarkly flag `app_postman-sms` hides the app in the add-step modal when false.
- No other app depends on this one.
- IMPORTANT: Testing a sendSms step sends a real SMS to the configured recipient. `sendsToRecipientsOnTest: true` only marks this (`actions/send-sms/index.ts`). AI Builder's `execute_step` tool description asks the model to confirm first, but no code enforces it (`helpers/mcp-bridge-tools.ts`).
- Business-critical rules are pinned in `__tests__/business-rules.critical.test.ts`. Its header states them.
- `__tests__/app.test.ts` also checks the 429 step delay through the HTTP client. It mocks `getPostmanEnv`, so it cannot share a file with the environment tests.

### Dynamic data

None.

## Actions

### sendSms

- POSTs `/campaigns/:campaignId/messages` with `recipient`, `language: 'english'` and `values.body` (`actions/send-sms/index.ts`).
- Recipient accepts digits, spaces, dashes, brackets and a leading `+`. Plumber strips every non-digit before sending (`actions/send-sms/schema.ts`).
- The label asks for a country code, but Plumber does not enforce one. Postman rejects `81234567` with `parameter_invalid`, and the user sees the template message.
- The message is trimmed and checked against 1,000 characters. `replaceInvalidCharacters` runs after the check. Some replacements lengthen the text (a tab becomes 7 spaces, `…` becomes `...`). Postman then rejects the longer body.
- A retry reruns the whole action and POSTs the SMS again, with no idempotency key.
- Plumber assumes a failed attempt means Postman did not accept the request. A 500, 502, 503, 520, 524, 504, timeout or connection reset can arrive after Postman accepted it. Any retry after such an attempt can send a second SMS, even if the last attempt got a 429.
- 524 is a Cloudflare origin timeout, so the origin may have finished the send.

## Triggers

None.

## Unresolved

Each item is a Linear issue. The Plumber team owns them.

- PRU-59: `parameter_invalid` always shows the template message.
- PRU-60: remove the unreachable branches in `is-still-verified.ts`.
- PRU-61: send Postman's `x-idempotency-key` on single send. Postman added it in `opengovsg/sgc-v2#1323`. Its public docs do not list it yet.
- PRU-62: check the message length after `replaceInvalidCharacters`.
