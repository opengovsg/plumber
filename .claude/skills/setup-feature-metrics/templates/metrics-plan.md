# Metrics plan template

Render the plan in chat with this structure. Fill every section. Write "none" when a section has no rows.

Part 1 is the brief. After approval, step 6 writes it into the PRD's **Success metrics** section, as [references/prd.md](../references/prd.md) describes. Part 2 is setup detail for the writers and stays in chat.

---

## Metrics plan: \<feature\>

## Part 1: Success metrics

### Hypothesis

- **Pain point**: \<user problem\>
- **Hypothesis**: If we ship \<feature\>, \<driver metric\> moves for \<segment\> because \<reason\>.
- **Evidence**: \<numbers and their source\>. \<Supports / undercuts\> the hypothesis.
- **Why run it**: \<one sentence, required when the evidence is weak\>

### Basic info

| Field              | Value                                           |
| ------------------ | ----------------------------------------------- |
| Target segment     | \<segment from the metric tree\>                |
| Driver metric      | \<driver metric from the metric tree\>          |
| Rollout mode       | early access / A/B experiment / general release |
| Variants           | \<what each group sees\>                        |
| Traffic split      | \<share per variant, or "everyone"\>            |
| Observation period | \<launch date\> to \<decision date\>            |
| Decision date      | \<date\>                                        |

### Metrics

| Type | Metric | Definition (numerator ÷ denominator) | Expected direction | Source |
| --- | --- | --- | --- | --- |
| Primary | \<name\> | \<users who … ÷ users who …\> | Up | PostHog / Postgres, human runs the query |
| Adoption |  |  | Up |  |
| Guardrail | Feature error rate | users with a feature exception ÷ feature users | Stays below threshold | PostHog |
| Health | \<driver of the segment the feature does not target\> |  | Flat |  |

### Thresholds and minimum signal

- **Feature error rate threshold**: \<threshold\> (baseline \<measured rate\>)
- **Minimum signal**: \<N\> users who used the feature before the result is readable.

### Decision rules

Agreed before launch. The team decides on the decision date with the data.

- **Promote**: \<primary metric\> moved \<direction\>, every guardrail held, and \<health metric\> stayed flat.
- **Iterate**: \<adoption metric\> is healthy, but \<primary metric\> did not move as expected.
- **Kill**: fewer than \<N\> users used the feature by the decision date, or a guardrail broke. Kill means removing the feature completely: \<removal actions from the reversibility list\>.

### Results

Filled in on the decision date: observed change per metric, the decision (promote, iterate or kill) and what we learned.

## Part 2: Setup

### Rollout

- **Reason**: \<why this mode\>
- **Cost**: \<the mode's blind spot for this feature\>
- **Flag key**: `<flag key from the user, or the slug when none existed>`

### Reversibility

| Change | Survives the flag turning off? | Removal action |
| --- | --- | --- |
| \<migration / persisted data / code path\> | yes / no | \<what a human does to remove it\> |

### Metric sources

| Type | Metric | Event and filter | Aggregation and window | Source status |
| --- | --- | --- | --- | --- |
| Primary | \<name\> | `<event>` where \<filter\> | \<unique users, 7 days\> | flowing / in code, not flowing / missing / blocked |
| Primary proxy (optional) | \<PostHog stand-in\> |  |  |  |
| Adoption |  |  |  |  |
| Guardrail | Feature error rate | `$exception` where \<feature filter\> | daily |  |
| Health |  |  |  |  |

Mark metrics measured outside PostHog (Postgres, Zendesk) with who runs the query. Mark a metric **blocked** when the feature cannot produce its population yet, and name the missing capability.

### Code changes

1. **[reuse / add property / new event]** \<file\>: \<change\>. Serves \<metric\>.

### PostHog objects to create

| Object | Name | Details |
| --- | --- | --- |
| Early access feature / experiment / annotation |  | stage `draft` |
| Insight | \<Feature\>: \<metric\> |  |
| Dashboard | \<Feature\> metrics | tag `feature:<slug>` |
| Alert |  | \<condition\> → \<channel\> |

### Notion and Linear

- **PRD**: \<PRD URL\>, or "new page in Plumber feature docs"
- **Decision issue**: "Decide: \<feature\>" in the \<Linear project\> project, due \<decision date\>, assigned to \<user\>

### Next steps for the user

- \<Move the stage to `beta` / launch the experiment\> at release.
- \<Human-tracked signals\>
