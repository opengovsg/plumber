---
name: write-app-agents
description: Use when documenting one Plumber app, or when writing or updating packages/backend/src/apps/<key>/AGENTS.md. Also use when an app change touches an invariant, limit, error kind, auth quirk, or critical test.
---

# Write an app AGENTS.md

The spec is [App AGENTS.MD](https://app.notion.com/p/42e77dbba788802d8a54d52694879266). The section headings are in [TEMPLATE.md](TEMPLATE.md). `.claude/rules/apps.md` stays the rule for adding an app.

One run covers one app. The developer names the key.

Write the file as short bullets under the template's headings. Cite the file behind each claim that is not obvious from the code. Write `Unknown` when the code does not settle a claim. A wrong sentence gets followed. Keep the app file under 200 lines. Move one action to `actions/<action>/AGENTS.md` only when adding it would pass 200 lines.

## 1. Draft from the repo

Read the app directory, then fill every template heading. Search Notion only for a page the developer names.

Read these, and skip a path that is absent:

- `packages/backend/src/apps/<key>/index.ts`
- Each trigger and action module
- `auth/`, `queue/`, `dynamic-data/`, and `common/` helpers
- `IMPORTANT` comments
- Existing tests, including `*.critical.test.ts` and `*.critical.itest.ts` headers
- App exceptions in `.claude/rules/backend.md`
- Any helper outside the app that names the key (e.g. `grep -rn "<key>" packages/backend/src/helpers`)

For each action, read `run` to the end and answer from the code what a retry repeats.

Done when every template heading holds a claim or `Unknown`.

## 2. Verify

Re-read the code behind every claim in the draft. Fix each claim the code contradicts. Then compare the draft with the template, heading by heading, and fill what is missing.

Watch for two functions with the same name and different behavior. Record them under "Rules".

Done when every claim matches a line of code and every template heading has been checked.

## 3. Interview

Show the draft. Ask the developer to correct a wrong sentence and to fill each `Unknown`. Ask a question below only where the draft is thin. Ask each question once.

Per app:

1. What does this app do in a pipe, and what does it leave out on purpose?
2. Which API docs, incident, support thread, or Notion page should an agent read first? Which parts are stale?
3. Which parameter, output key, order, or timezone change would break pipes that are already running?
4. What looks like a bug and is a product decision?
5. Whose credentials does a run use, what does the user set up in the third party, and what differs in staging?
6. What is the third party's rate limit? Does it count HTTP requests or jobs? What does hitting it look like in Datadog?
7. Which fields are PII, and which have been logged by mistake?
8. Which LaunchDarkly flags are still live, and which temporary code is now permanent?
9. What fails only against the real API?
10. Which rules in this file should a critical test pin?

Per action, only where the draft is thin:

1. Which input does not mean what its label says?
2. Which output keys do later steps depend on?
3. Does a retry send a second email, row, payment, or letter?
4. What limit is real, and what happens past it?
5. What error text does the user see, and what caused it?

Apply each answer. Record a team assumption as an assumption, with its consequence (e.g. "Plumber assumes a timed-out request did not land. If it did, the retry creates a second case.").

Done when every `Unknown` is resolved or the developer accepts it by name, and the developer approves the draft.

## 4. Pin critical rules

For each rule the developer named in question 10:

1. Find the existing tests that already pin it.
2. Move database-free tests verbatim into `packages/backend/src/apps/<key>/__tests__/business-rules.critical.test.ts`. Move database tests into `packages/backend/src/apps/<key>/__tests__/business-rules.critical.itest.ts`. Each test lives in one file.
3. Add a test only for a case no existing test covers.
4. State the rules verbatim in the file's header comment.
5. Break the rule in the code, run the file, and restore the code.

Done when the moved and new tests pass, each rule's tests go red when the rule breaks, and the app's other tests still pass. Name each critical test file under "Flags, dependencies, and tests".

## 5. Write

Write `packages/backend/src/apps/<key>/AGENTS.md`.

Write `packages/backend/src/apps/<key>/CLAUDE.md` with the single line `@AGENTS.md`.

On the first app only, add this sentence to the root `AGENTS.md` and to `.claude/rules/apps.md`:

`Before changing packages/backend/src/apps/<key>/, read that directory's AGENTS.md if it has one.`

Add this rule to `.claude/rules/apps.md` if it is missing:

`A PR that changes an invariant, a limit, an error kind, an auth quirk, or a critical test updates that app's AGENTS.md in the same PR. A new app ships the file even when sections still say Unknown.`

Run `pnpm exec oxfmt` on every changed file.

## 6. Check loading

After the first file lands, ask the developer to open a fresh chat that does not touch that app. If that chat still receives the file, keep `AGENTS.md` as a pointer and move the body to `APP.md`. Nothing auto-loads `APP.md`.
