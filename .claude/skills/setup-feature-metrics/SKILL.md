---
name: setup-feature-metrics
description: >
  Set up success metrics for a feature in PostHog: a rollout (early access, A/B experiment or general release), instrumentation, a dashboard and alerts. Use when shipping a feature or experiment, when asked how to measure a feature, or when asked to set up a PostHog experiment, early access feature, feature dashboard or success metric.
---

# Setup feature metrics

Answer "is this feature working?" with data. The deliverables are:

- live PostHog objects (flag, early access feature or experiment, insights, dashboard, alerts),
- the minimal code changes that feed them,
- a **Success metrics** brief in the feature's Notion PRD, for the PM and designer,
- a Linear issue due on the decision date.

The main thread owns the conversation with the user. Subagents do the discovery, the writes and the verification. They cannot ask the user anything, so relay each **Open questions** list they return.

Hard rules:

- **Evidence before setup.** State the pain point, the hypothesis and the existing evidence before designing any metric.
- **One approval gate.** Present the full plan. Launch the writers, and write to Notion and Linear, only after the user approves it.
- **Reuse before you add.** In order: reuse an event as it fires, add a property to an existing `capture` call, fire an existing event from a new code path, and only then add a new event.
- **Create and update only.** Never delete, archive, end or ship anything in PostHog.

## Subagents

| Agent | Step | Can | Cannot |
| --- | --- | --- | --- |
| `feature-metrics-code-scout` | 1 | Read code, run read commands | Edit files, call PostHog |
| `feature-metrics-posthog-scout` | 1, 2 | Read and query PostHog | Edit files, run commands |
| `feature-metrics-code-writer` | 7 | Edit code, run lint and typecheck | Call PostHog |
| `feature-metrics-posthog-writer` | 7 | Create and update PostHog objects | Edit files, run commands |
| `feature-metrics-verifier` | 8 | Read code and PostHog, run checks | Edit files |

Launch agents of the same step in one message, in the foreground, so they run in parallel and their results return directly. Pass each one everything it needs in its prompt. Subagents see none of this conversation.

**Verify load-bearing claims.** Before a scout claim changes the rollout mode or marks a metric blocked, read the cited `file:line` yourself.

## Workflow

### 1. Gather and discover

First ask for the feature's PRD link and Linear link, if they exist. Read what the user gives, as [references/prd.md](references/prd.md) describes. Use it to pre-fill the questions below and the later steps.

Then ask the user two questions in one message:

1. **Target**: which segment does the feature target, and which driver metric should it move? Offer the segments and drivers in [references/metric-tree.md](references/metric-tree.md), such as "dormant users, dormant pool activation rate". Accept a specific metric too.
2. **Flag key**: what is the feature flag key? Accept "none yet". Then the slug becomes the key of the new flag.

Wait for both answers. Treat a specific metric as a draft. Step 4 confirms or replaces it. Use the flag key as the flag.

Identify the change:

- On a feature branch, take the diff against `develop-v2` (`jj diff --from develop-v2` or `git diff develop-v2...HEAD`).
- With no diff, ask which feature to plan for. The feature may not be built yet. Plan its events from the description.

Pick a kebab-case **slug** for the feature. Search the changed files for flag keys and flag checks, so the PostHog scout needs no second run. If the code checks a different key from the user's, ask which one is right before launching the scouts. Keep both answers in the draft plan. Step 6 writes them to the experiment record once the plan is approved.

Then launch both scouts in parallel:

- `feature-metrics-code-scout` with the diff range or feature description and the flag key.
- `feature-metrics-posthog-scout` with the description, the slug, the flag keys, the driver metric and any draft metric, so it can report their events and baselines.

Done when both fact sheets are back.

### 2. Test the hypothesis

Write down three things, asking the user only for what the fact sheets cannot show:

1. **Pain point**: the user problem this feature targets.
2. **Hypothesis**: "If we ship X, metric Y moves for segment S because Z." Y is the driver metric from step 1.
3. **Evidence**: numbers that support or undercut the hypothesis.

For numbers the fact sheets lack, relaunch `feature-metrics-posthog-scout` with the specific questions. Use the `get-metrics-sql` skill for Postgres facts such as pipe counts.

Done when all three are stated. If the evidence undercuts the hypothesis, say so and ask whether to continue. A weak case may still run as a cheap, reversible trial. Record that reason in the plan.

### 3. Choose the rollout mode

Pick one mode with [references/rollout-modes.md](references/rollout-modes.md): **early access**, **A/B experiment** or **general release**. Use the user's flag key. Prefer the early access feature or flag the PostHog fact sheet found for it. Check the code scout's **Flags** section: every entry point must sit behind the chosen flag, or the kill switch is partial. Recommend a mode with its reason and confirm it with the user.

Done when the user confirms the mode and every entry point is behind the chosen flag or listed as a reversibility gap.

### 4. Design the metrics

Follow [references/metric-design.md](references/metric-design.md) to define:

- one **primary metric** tied to the hypothesis. Start from the draft metric, or derive one from the driver metric and segment. Sharpen it into an event, filter and aggregation. If the draft measures usage, runs or a pipe funnel stage rather than a user outcome, propose an outcome metric and keep the draft as the adoption metric, with the user's agreement,
- an **adoption metric** that separates "nobody found it" from "it did not help",
- one to three **guardrail metrics**, always including the feature's error rate,
- one **health metric**: the driver of the segment the feature does not target, expected to stay flat,
- the **decision criteria**: the decision date, each metric's expected direction and the outcome rules for promote, iterate or kill.

Derive candidates first, then grill one question at a time on what remains. Done when every metric names its event, filter, aggregation and owner decision.

### 5. Map metrics to events

Using both fact sheets, mark each metric's source as **flowing**, **in code but not yet flowing** or **missing**. For each missing source, propose the smallest code change, ranked by the reuse order in the hard rules.

Done when every metric has a source status and every missing source has a proposed code change.

### 6. Present the plan for approval

Render [templates/metrics-plan.md](templates/metrics-plan.md) in chat. Ask for one approval that covers the code changes, every PostHog object, the PRD page it will change or create, and the Linear issue. Apply the user's edits and re-present until they approve.

Once approved:

- write the experiment record with [references/experiment-record.md](references/experiment-record.md),
- write the brief into the PRD with [references/prd.md](references/prd.md).

Done when the user approves the plan, the record is written and the PRD holds the brief.

### 7. Apply

Launch both writers in parallel, each with the approved plan verbatim. Give the PostHog writer the PRD URL from step 6 too:

- `feature-metrics-code-writer` when the plan has code changes.
- `feature-metrics-posthog-writer` when the plan has PostHog objects and a PostHog tool is connected. Without one, list each object with the fields a human enters in the PostHog UI.

When the PostHog writer returns, add its links to the experiment record, as [references/experiment-record.md](references/experiment-record.md) describes.

Done when both writers return a status for every plan item and, if the PostHog writer ran, the JSON file holds the links it returned.

### 8. Verify and report

Launch `feature-metrics-verifier` with the plan and both writers' results. Then report:

- a table of every PostHog object, its URL and its verdict,
- the code changes made and their verdicts,
- the PRD URL and the path of the `experiments/<flag-key>.json` file,
- every failure a human must fix,
- the decision date,
- open items: metrics that wait on deployed code, lifecycle steps left to the user, and signals a human tracks.

### 9. Create the decision issue

Create the Linear decision issue with [references/decision-reminder.md](references/decision-reminder.md). Use the Slack reminder in that file when Linear is unreachable or the user asks for Slack. Then add the issue and dashboard links to the PRD and the experiment record.

Done when the PRD and the record link the issue or the Slack reminder.
