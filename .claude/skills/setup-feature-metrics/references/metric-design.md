# Metric design

How to turn a hypothesis into metrics a human can act on. Read this at step 4 of the skill. The event conventions at the end apply at step 5.

## Metric roles

| Role | Count | Answers | Example (AI Builder step suggestions) |
| --- | --- | --- | --- |
| **Primary** | Exactly one | Did the hypothesis hold? | 7-day activation rate of new users who opened AI Builder. |
| **Adoption** | One | Did users find and use the feature? | Users who accepted a suggested step, per week. |
| **Guardrail** | One to three | Did the feature hurt something else? | Feature error rate. Drop-off from created to tested. |
| **Health** | One | Did the segment the feature does not target stay flat? | 30-day retention signal, for an activation feature. |

When PostHog cannot compute the primary metric, such as first real runs in Postgres, keep it as the primary and add a PostHog **proxy** row for the dashboard. The verdict still uses the primary.

The primary metric measures an outcome, not usage. "Suggestions accepted" is adoption. "New users with a pipe running within 7 days" is an outcome.

The primary metric counts users. It is one driver in [metric-tree.md](metric-tree.md), such as an activation rate or retained active users, for one segment, and the plan names both. Runs, cost per run and time saved are diagnostic only, so they never fill the primary row.

Every metric names its **event**, its **filter** (flag, enrollment property or variant), its **aggregation** (unique users, count, ratio, funnel conversion) and its **window**. Write each ratio's definition as numerator ÷ denominator.

The health metric must be readable on the decision date. Use the 30-day retention signal, not the 1-quarter retention rate, unless the decision falls at quarter end.

Every metric also states an **expected direction**: up, flat or stays below a threshold. The team sets no numeric target at launch. The observed change on the decision date calibrates targets for later features.

## Deriving candidates

Propose candidates from the feature's shape before asking anything:

| The feature… | Primary candidates | Funnel to watch | Guardrail candidates |
| --- | --- | --- | --- |
| Adds a new way to create pipes | 7-day activation, split by creation path | Full funnel, split by creation path | Activation of users who skip the feature |
| Changes the editor or a testing step | 7-day activation | Created to tested, tested to published | Time to publish. Drop-off at the changed stage. |
| Adds user-generated content | Newly activated users who started from shared content | Created to first real run, for pipes built from content | Team moderation effort. Low-quality content share. |
| Adds an AI Builder capability | 7-day activation of AI Builder users | Created to published, for AI Builder pipes | AI Builder error rate. Messages per session. |
| Changes onboarding or empty states | 7-day and 30-day activation | Created to tested, for new users' first pipes | Support tickets on the changed flow |
| Helps users manage many pipes, such as folders | 30-day retention signal, for active users with several pipes | None | 7-day activation. Support tickets on the changed flow. |
| Wins back lapsed users | Reactivation rate | Published to first real run, for lapsed users' pipes | Unsubscribes or complaints, when it sends messages |

## Pipe funnel

The funnel in [metric-tree.md](metric-tree.md) is diagnostic. It shows where pipes stall. The primary metric decides promote, iterate or kill.

- **Guardrail**: drop-off at the stage the feature changes.
- **Comparison**: follow the rollout mode. Compare variants for an A/B experiment, enrolled vs other users for early access, and before vs after launch for a general release.
- **No significance claim.** Variants split users, but the funnel counts pipes. One user's pipes are not independent, so report the funnel as descriptive.
- **Variant join.** PostHog knows each user's variant, while tested and first real run live in Postgres. Splitting those stages by variant needs the variant's user ids joined to Postgres pipes. State in the plan whether the join happens or only created to published is split.
- **Mature pipes only.** Count pipes created at least 30 days before the readout. For before vs after, use equal-length windows on each side of the launch.

## Other releases in the window

For a general release, list the releases in the observation window that change the same segment's path, from the `develop-v2` history. When any exist, the primary metric shows their joint effect. Say so in the plan, and judge the feature's own effect from its adoption and guardrail metrics. An A/B experiment or early access comparison needs no list, since both groups see the other releases.

## Error rate guardrail

Always add the **feature error rate** as a guardrail. Its threshold is 1%, or the measured 30-day baseline of the feature area when that is higher. Report the baseline beside the threshold. Exceptions reach PostHog as `$exception` events with source maps. Run `read-data-schema` on `$exception` properties to find the property that locates the feature's code. Define the rate as users with a feature exception divided by feature users.

## Plumber facts

- **North star**: active users per quarter. Its drivers and their definitions live in [metric-tree.md](metric-tree.md). Take baselines from the PostHog fact sheet or a `get-metrics-sql` query, never from memory. Run `metric-list` for an approved catalog definition. If none exists, use the metric tree definition and offer to save it as a proposed catalog metric.
- **Postgres metrics**: the funnel stages and their sources live in [metric-tree.md](metric-tree.md). Agents cannot reach production Postgres. Write the query with the `get-metrics-sql` skill and mark the metric "human runs the query" in the plan. Postgres often already records feature usage, such as `flows.config.templateConfig.templateId`, so check it before adding events.
- **Support load**: Zendesk syncs into the PostHog data warehouse as `zendesk_tickets` and related tables. Query them with `execute-sql` when the feature changes a user-facing flow. Read the sync warnings in the result. A paused sync makes the guardrail stale, so report it as human-tracked.

## Grilling

Ask one question at a time, only on what the code and data cannot answer. Investigate instead of asking whenever an answer is findable.

1. **Expected direction**: confirm the direction for each metric, and the guardrail thresholds.
2. **Minimum signal**: how many adopting users make the result readable? Below it, the outcome is "not enough signal", not a verdict.
3. **Decision date**: default 30 days after launch. Shorten or extend it for the feature's traffic. Without a launch date, write it as "launch + N days". For a retention feature, decide on the 30-day retention signal and confirm with the 1-quarter retention rate at quarter end.
4. **Alert destination**: which Slack channel or email receives alerts? Offer the channels from the PostHog fact sheet's **Destinations**, or search Slack for them. When the answer matches several channels, list them and ask which one.
5. **Linear project**: which Prumber project does the feature belong to? Read it from the Linear link when the user gave one.

Stop when every metric has its definition and every question has an answer.

## Decision criteria

The team decides on the decision date with the data. With no numeric target, the outcomes guide that call:

- **Promote**: the primary metric moved in the expected direction, guardrails held, and the health metric stayed flat. Promotion needs no further engineering work.
- **Iterate**: adoption is healthy but the primary metric did not move as expected.
- **Kill**: adoption stays below the minimum signal after the decision date, or a guardrail breaks. Killing means removing the feature completely. The plan's reversibility list names what removal involves.

## Alerts

Alert on what needs a human before the decision date:

- feature error rate above its threshold,
- a guardrail moving the wrong way,
- adoption falling to zero after launch, which signals a broken entry point.

Leave the primary metric without an alert. It is read on the decision date.

## Event conventions

- **Reuse first.** Check `read-data-schema` and existing `posthog.capture` calls before adding an event.
- **Names**: follow the area's existing style. Core objects use `<object>_<past-tense verb>` (`flow_created`, `tile_created`). AI Builder uses `ai_builder:<action>`.
- **Capture on success.** Fire after the mutation succeeds, as `flow_created` does. `flow_published` fires on click, so it counts attempts. The server event `flow_publish_succeeded` counts real publishes.
- **Copy the idiom.** Write the call the way the nearest existing `capture(` call does, such as the `usePostHog()` hook or the `@/posthog` client.
- **Properties**: send ids and categories (`flow_id`, `template_id`, `source`). Keep emails, names and other personal data out of event properties. `posthog.identify` already sets the person.
- **Report swallowed errors.** A `catch` block in the feature that discards the error hides it from the error-rate guardrail. Route it through `captureException`.
- **Split by path.** When a metric compares creation paths, add a `source` property to the existing event instead of creating one event per path.
