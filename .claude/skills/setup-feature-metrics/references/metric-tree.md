# Plumber metric tree

The team's agreed metrics, from the north star down to the drivers a feature can move and the funnel that explains them. Read this at steps 2 and 4 of the skill. A feature's primary metric names the driver it moves and the segment it targets.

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
| **Signed up, not running** | Signed up, no pipe running on real data. **Dormant** after 30+ days. | Never created a pipe. Created a pipe, never published. Published, never ran. | Newly activated users |
| **Previously active** | Had a pipe run on real data in an earlier quarter. | Active last quarter (keep active). Lapsed for 1+ quarters (win back). | Retained active users |

## Driver metrics

| Metric | Definition | Use |
| --- | --- | --- |
| **Newly activated users per quarter** | Officers whose first pipe ran on real data this quarter. Split: within 30 days of sign-up, or later. | Shows whether growth comes from new officers. |
| **Retained active users per quarter** | Officers active this quarter and in an earlier quarter. | Shows whether officers keep automating. |
| **30-day activation rate** | Share of new users with at least one pipe running on real data within 30 days of first login. | Grouped by sign-up month. |
| **7-day activation rate** | The same, within 7 days of first login. | Early signal after a feature launches. |
| **Dormant pool activation rate** | Share of dormant users who get a first pipe running on real data in the quarter. | Grouped by quarter. |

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
| Published | Postgres `flows.active` | PostHog `flow_published` fires on click, so it counts attempts. |
| First real run | Postgres `executions` with `test_run = false` | Not in PostHog. |

PostHog alone shows created → published only. The full funnel is a Postgres query that a human runs.

## Read beside the north star

These metrics add context. They never count towards the north star.

- **Active pipes per quarter** shows depth. When pipes grow faster than users, existing users are doing more, not new officers joining.
- **Cost per active user per quarter** ties cost to the north star.
- **Ease of use** measures satisfaction with the no-code experience.

## Diagnostic only

**Automation runs per quarter**, **cost per automation run** and **time saved** stay off the primary row. Power users inflate runs: one user accounts for about 40% of them. Time saved is an estimate from an assumed time per step, not a measurement. Use runs for capacity planning and infrastructure cost only.
