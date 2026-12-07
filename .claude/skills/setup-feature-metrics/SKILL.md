---
name: setup-feature-metrics
description: >
  Set up success metrics for a feature in PostHog: a rollout (early access,
  A/B experiment or general release), instrumentation, a dashboard and
  alerts. Use when shipping a feature or experiment, when asked how to
  measure a feature, or when asked to set up a PostHog experiment, early
  access feature, feature dashboard or success metric.
---

# Setup feature metrics

Answer "is this feature working?" with data. The deliverable is live PostHog
objects (flag, early access feature or experiment, insights, dashboard,
alerts), the minimal code changes that feed them, and a plan in chat that
names the decision date.

The main thread owns the conversation with the user. Subagents do the
discovery, the writes and the verification. They cannot ask the user
anything, so relay each **Open questions** list they return.

Hard rules:

- **Evidence before setup.** State the pain point, the hypothesis and the
  existing evidence before designing any metric.
- **One approval gate.** Present the full plan. Launch the writers only
  after the user approves it.
- **Reuse before you add.** In order: reuse an event as it fires, add a
  property to an existing `capture` call, fire an existing event from a new
  code path, and only then add a new event.
- **Create and update only.** Never delete, archive, end or ship anything in
  PostHog.

## Subagents

| Agent                            | Step | Can                               | Cannot                   |
| -------------------------------- | ---- | --------------------------------- | ------------------------ |
| `feature-metrics-code-scout`     | 1    | Read code, run read commands      | Edit files, call PostHog |
| `feature-metrics-posthog-scout`  | 1, 2 | Read and query PostHog            | Edit files, run commands |
| `feature-metrics-code-writer`    | 7    | Edit code, run lint and typecheck | Call PostHog             |
| `feature-metrics-posthog-writer` | 7    | Create and update PostHog objects | Edit files, run commands |
| `feature-metrics-verifier`       | 8    | Read code and PostHog, run checks | Edit files               |

Launch agents of the same step in one message, in the foreground, so they
run in parallel and their results return directly. Pass each one everything
it needs in its prompt. Subagents see none of this conversation.

**Verify load-bearing claims.** Before a scout claim changes the rollout
mode or marks a metric blocked, read the cited `file:line` yourself.

## Workflow

### 1. Gather and discover

Before any discovery, ask the user two questions in one message:

1. **Metric**: what metric are you measuring? This is the outcome the
   feature should move, such as "share of new pipes that reach a first
   real run".
2. **Flag key**: what is the feature flag key? Accept "none yet". Then
   the slug becomes the key of the new flag.

Wait for both answers. Treat the metric as the primary metric candidate
and the flag key as the flag to use.

Identify the change:

- On a feature branch, take the diff against `develop-v2`
  (`jj diff --from develop-v2` or `git diff develop-v2...HEAD`).
- With no diff, ask which feature to plan for. The feature may not be built
  yet. Plan its events from the description.

Pick a kebab-case **slug** for the feature. Search the changed files for
flag keys and flag checks, so the PostHog scout needs no second run. If
the code checks a different key from the user's, ask which one is right
before launching the scouts. Keep both answers in the draft plan. Step 6
writes them to the experiment record once the plan is approved.

Then launch both scouts in parallel:

- `feature-metrics-code-scout` with the diff range or feature description
  and the flag key.
- `feature-metrics-posthog-scout` with the description, the slug, the flag
  keys and the user's metric, so it can report the metric's events and
  baseline.

Done when both fact sheets are back.

### 2. Test the hypothesis

Write down three things, asking the user only for what the fact sheets
cannot show:

1. **Pain point**: the user problem this feature targets.
2. **Hypothesis**: "If we ship X, metric Y moves because Z." Y is the
   user's metric from step 1.
3. **Evidence**: numbers that support or undercut the hypothesis.

For numbers the fact sheets lack, relaunch `feature-metrics-posthog-scout`
with the specific questions. Use the `get-metrics-sql` skill for Postgres
facts such as pipe counts.

Done when all three are stated. If the evidence undercuts the hypothesis,
say so and ask whether to continue. A weak case may still run as a cheap,
reversible trial. Record that reason in the plan.

### 3. Choose the rollout mode

Pick one mode with [references/rollout-modes.md](references/rollout-modes.md):
**early access**, **A/B experiment** or **general release**. Use the user's
flag key. Prefer the early access feature or flag the PostHog fact sheet
found for it. Check the
code scout's **Flags** section: every entry point must sit behind the chosen
flag, or the kill switch is partial. Recommend a mode with its reason and
confirm it with the user.

### 4. Design the metrics

Follow [references/metric-design.md](references/metric-design.md) to define:

- one **primary metric** tied to the hypothesis. Start from the user's
  metric. Sharpen it into an event, filter and aggregation. If it measures
  usage rather than an outcome, propose an outcome metric and keep theirs
  as the adoption metric, with the user's agreement,
- an **adoption metric** that separates "nobody found it" from "it did not
  help",
- one to three **guardrail metrics**, always including the feature's error
  rate,
- the **decision criteria**: the decision date plus the result that means
  promote, iterate or kill.

Derive candidates first, then grill one question at a time on what remains.
Done when every metric names its event, filter, aggregation and owner
decision.

### 5. Map metrics to events

Using both fact sheets, mark each metric's source as **flowing**, **in code
but not yet flowing** or **missing**. For each missing source, propose the
smallest code change, ranked by the reuse order in the hard rules.

### 6. Present the plan for approval

Render [templates/metrics-plan.md](templates/metrics-plan.md) in chat. Ask
for one approval that covers the code changes and every PostHog object.
Apply the user's edits and re-present until they approve.

Once approved, write the experiment record to
`experiments/<flag-key>.json` at the repo root. `<flag-key>` is the flag
key in kebab case: lowercase, with spaces, underscores and camelCase
boundaries turned into hyphens. For example, `aiStepSuggestions` becomes
`ai-step-suggestions.json`. Create the directory if it is missing.

```json
{
  "slug": "<slug>",
  "metric": "<the approved primary metric, as the user stated it>",
  "flagKey": "<the exact flag key, or the slug when none existed>"
}
```

If the file already exists, read it first:

- When its `flagKey` differs from the selected key, two flags share one
  kebab-case name. Do not overwrite it. Ask the user for a distinct file
  name.
- When its `flagKey` matches, this is a rerun. Replace `slug`, `metric`
  and `flagKey`, and remove `dashboardUrl` and `metrics` from the earlier
  run, so old links never sit beside a new metric. Step 7 adds fresh
  links. Keep any other fields.

### 7. Apply

Launch both writers in parallel, each with the approved plan verbatim:

- `feature-metrics-code-writer` when the plan has code changes.
- `feature-metrics-posthog-writer` when the plan has PostHog objects and a
  PostHog tool is connected. Without one, list each object with the fields
  a human enters in the PostHog UI.

When the PostHog writer returns, add the dashboard link and every metric
insight link to `experiments/<flag-key>.json`. Keep the existing fields,
and replace any links from an earlier run:

```json
{
  "dashboardUrl": "<dashboard URL>",
  "metrics": [
    { "role": "primary", "name": "<Feature>: <metric>", "url": "<insight URL>" },
    { "role": "adoption", "name": "...", "url": "..." },
    { "role": "guardrail", "name": "...", "url": "..." }
  ]
}
```

List every object the writer marked **created**, **updated** or
**reused**. Leave out objects marked **failed**, and leave a metric out
when it has no insight, for example a metric measured in Postgres. Never
write a URL the writer did not return. Without a PostHog tool, leave the
links out and say so in the report.

Done when both writers return a status for every plan item and, if the
PostHog writer ran, the JSON file holds the links it returned.

### 8. Verify and report

Launch `feature-metrics-verifier` with the plan and both writers' results.
Then report:

- a table of every PostHog object, its URL and its verdict,
- the code changes made and their verdicts,
- the path of the `experiments/<flag-key>.json` file,
- every failure a human must fix,
- the decision date,
- open items: metrics that wait on deployed code, lifecycle steps left to
  the user, and signals a human tracks.

### 9. Offer a decision reminder

Ask whether the user wants a Slack message scheduled for the decision
date. If yes, ask where it should go (a channel or a DM to themselves)
and at what time. Default to 10:00 Singapore time on the decision date.

With a Slack tool connected that can schedule messages, schedule this
message only after the user confirms the channel, date and time:

> Decision due for \<feature\> (`<flag key>`): promote, iterate or kill.
> Dashboard: \<dashboard URL\>. Criteria: \<promote / iterate / kill
> conditions from the plan\>.

Then report the channel and the send time. Slack schedules messages at
most 120 days ahead. For a later date, say so and give the fallback below.

Without a Slack tool, or if scheduling fails, give a `/remind` command
the user can paste, built from the destination and time they confirmed:

- Channel: `/remind #<channel> "Decide on <feature>: <dashboard URL>" on <date> at <time>`
- DM to themselves: `/remind me "Decide on <feature>: <dashboard URL>" on <date> at <time>`

`/remind` reads the time in the user's Slack time zone. Convert the
confirmed time to that zone, or tell the user which zone the command
assumes.

If the user declines, skip this step.
