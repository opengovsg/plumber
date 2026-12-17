# <App name>

User guide: <url>

API docs:

- <API name>: <url>

App key: `<key>`. Read <first page> first. <Which parts are stale, or "The page is current.">

## App

What this app does in a pipe.

### Rules

Hard guardrails, one per line. Pair each prohibition with the reason or the positive target.

### Breaking changes

Saved parameter keys, output paths later steps reference, and encodings. Changing one breaks running pipes.

### Auth and hosts

Hosts and auth headers, with the file that sets them. What expires, what the run error looks like, and how the user fixes it. What differs in staging.

### Limits

Queue settings and why they are set that way. The third party's limit, and whether it counts HTTP requests or jobs. What happens past each limit, and the Datadog log for it.

### Errors

One table mapping each response to what the user sees and its `kind`, with the file that maps them.

### Data and logging

PII fields, what logs record, and anything logged by mistake.

### Flags, dependencies, and tests

LaunchDarkly flags still live. Other apps this one depends on. Business-critical rules and the `*.critical.test.ts` that pins them.

### Dynamic data

Each handler, what its option value stores, and what it needs to resolve.

## Actions

### <key>

Bullets, each citing a file where the claim is not obvious:

- What it does, and any input that does not mean what its label says.
- Output keys later steps depend on.
- What a retry repeats, read from the code.
- Limits that apply only here.
- Product decisions that look like bugs.

## Triggers

### <key>

Same bullets as an action, only where the trigger differs.

## Unresolved

"None.", or each open question with the person who knows.
