# Plumber metric tree

The team's agreed metrics, from the north star down to the drivers a feature can move and the funnel that explains them. Read this at steps 2 and 4 of the skill. A feature's primary metric names the driver it moves and the segment it targets.

IMPORTANT: this file copies the Notion [Metrics](https://app.notion.com/p/12077dbba78880d380bde9ba3c94b557) page, which is the source of truth. When the two disagree, follow Notion and tell the user the copy is stale.

## North star

**Active users per quarter**: user accounts that own a pipe with at least one **run** in the quarter. It equals **newly activated users** plus **retained active users**.

- A **run** is any execution on real data, including failed and pending ones, because the user intended the pipe to run. Test runs never count. A trigger or a schedule can start it.
- The pipe's owner gets the credit, not its collaborators.
- Each user account counts once.
- Deleted pipes and accounts still count in the quarters they ran.
- Quarters are calendar quarters in Singapore time.

The `get-metrics-sql` skill's glossary holds the SQL for these terms.

It reflects the mission "Empower every public officer to automate manual, time-consuming work."

## Segments

Each segment reaches the north star through one driver.

| Segment | Definition | Sub-segments | Driver |
| --- | --- | --- | --- |
| **Not yet on Plumber** | Public officers who have not signed up. About 150k across WOG. | Out of scope for now. | Newly activated users |
| **Signed up, not running** | Signed up, no run yet. **Dormant** after 30+ days. | Never created a pipe. Created a pipe, never published. Published, never ran. | Newly activated users |
| **Active last quarter** | Had a run last quarter. | None. | Retained active users, through the 1-quarter retention rate |
| **Lapsed** | Had a run in an earlier quarter, but none last quarter. | None. | Retained active users, through the reactivation rate |

## Choosing a segment

Ask whose problem the feature solves:

- **Activation**: it removes something that stops a user from getting a first run, such as editor friction, setup steps or empty states. Existing users have already got past it.
- **Retention**: it fixes a problem that only appears once a user has pipes running, such as organising many pipes, maintenance or monitoring. New users do not hit it yet.

When a feature helps both, pick the segment whose problem is worse for the primary metric. Track the other segment's driver as the health metric. Narrow the segment to the users the feature can help, such as users with several pipes for folders.

## Driver metrics

| Metric | Definition | Use |
| --- | --- | --- |
| **Newly activated users per quarter** | Users whose first run happened this quarter. Split: within 30 days of sign-up, or later. | Shows whether growth comes from new users. |
| **Retained active users per quarter** | Users active this quarter and in an earlier quarter. | Shows whether users keep automating. |
| **30-day activation rate** | Share of new users with a first run within 30 days of first login. | Grouped by sign-up month. |
| **7-day activation rate** | The same, within 7 days of first login. | Early signal after a feature launches. |
| **Dormant pool activation rate** | Share of dormant users with a first run in the quarter. | Grouped by quarter. |
| **1-quarter retention rate** | Share of last quarter's active users with a run this quarter. | Moves for the active last quarter segment. `get-metrics-sql` Recipe 3 holds the SQL. |
| **30-day retention signal** | Share of last quarter's active users with a run in the 30 days after launch. Compare with a control group, or with the same window a year earlier. | Early signal for a retention feature. Confirm with the 1-quarter retention rate. |
| **Reactivation rate** | Share of lapsed users with a run this quarter. | Moves for the lapsed segment. |

**First login** has no stored timestamp. Activation uses `users.created_at` as its start, counting only users whose `last_login_at` is set.

- This excludes accounts that never logged in, such as abandoned OTP requests and invited collaborators who never signed in.
- It starts the clock early for collaborators invited before their first login. Their activation rates read slightly low.
- A `first_login_at` column would make this exact. Raise it with engineering before relying on small activation changes.

## Supporting metrics: pipe funnel

The pipe funnel explains why an activation driver moved. It never fills the primary row. It counts **pipes**. Activation is the user-level view.

**Stages**: created → tested → published → first real run. A pipe reaches a stage when it gets there within 30 days of creation. Group pipes by creation month.

| Metric | Definition |
| --- | --- |
| **Stage conversion** | Share of pipes at one stage that reach the next stage. |
| **Drop-off rate** | 1 minus stage conversion. |
| **Time to next stage** | Median time between two stages, for pipes that reach both. |

| Stage | Source | Note |
| --- | --- | --- |
| Created | PostHog `flow_created` |  |
| Tested | Postgres `executions` with `test_run = true` | Not in PostHog. |
| Published | PostHog `flow_publish_succeeded` | Server event, sent only when a publish succeeds. The browser's `flow_published` fires on click, so it counts attempts. |
| First real run | Postgres `executions` with `test_run = false` | Not in PostHog. |

PostHog shows created → published. Tested and first real run are Postgres queries that a human runs.

## Read beside the north star

These metrics add context. They never count towards the north star.

- **Active pipes per quarter** shows depth. When pipes grow faster than users, existing users are doing more, not new users joining.
- **Cost per active user per quarter** ties cost to the north star.
- **Ease of use** measures satisfaction with the no-code experience.

## Diagnostic only

**Automation runs per quarter**, **cost per automation run** and **time saved** stay off the primary row. Power users inflate runs: a few users account for most of them. Time saved is an estimate from an assumed time per step, not a measurement. Use runs for capacity planning and infrastructure cost only.
