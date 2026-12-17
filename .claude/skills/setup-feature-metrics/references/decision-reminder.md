# Decision reminder

How to set the step 7 reminder for the decision date. Use a Linear issue first. Use Slack when Linear is unreachable or the user asks for Slack.

## Linear issue

Linear is reachable through the OGP Gateway MCP. Find the tools with `portal_codemode_search`, then call them through `portal_codemode_execute`.

Keep one decision issue per feature. Before creating one, look for an existing issue:

- the experiment record's `linearIssueUrl`, on a rerun,
- else an open issue titled `Decide: <feature>` in the feature's project.

When one exists, update it with `linear_save_issue` and its `id`, using the fields below. Otherwise create one with the same fields after the user approves the plan:

- **Team**: `Prumber` (key `PRU`). The older `Plumber` team (`PLU`) is a different team.
- **Project**: the Prumber project the feature belongs to, from the approved plan. Each issue sits in its feature's project, so decisions stay tied to an objective. IMPORTANT: other teams reuse project names, such as Orion's "Ongoing · Tech debt & chores". Pass the project's URL from `linear_list_projects`, not its name, or Linear rejects the name as ambiguous.
- **Title**: `Decide: <feature>`
- **Due date**: the decision date.
- **Assignee**: the user who ran the skill. Find them with `linear_get_user` using `me`.
- **Description**: the hypothesis, the decision rules from the brief and links to the PRD and the dashboard.

Report the issue URL. Add it to the PRD links table and the experiment record.

## Slack fallback

Ask where the reminder should go (a channel or a DM to the user) and at what time. Default to 10:00 Singapore time on the decision date.

With a Slack tool connected that can schedule messages, schedule this message only after the user confirms the channel, date and time:

> Decision due for \<feature\> (`<flag key>`): promote, iterate or kill. PRD: \<PRD URL\>. Dashboard: \<dashboard URL\>.

Then report the channel and the send time. Slack schedules messages at most 120 days ahead. For a later date, say so and give the `/remind` command below.

Without a Slack tool, or if scheduling fails, give a `/remind` command the user can paste, built from the destination and time they confirmed:

- Channel: `/remind #<channel> "Decide on <feature>: <PRD URL>" on <date> at <time>`
- DM to the user: `/remind me "Decide on <feature>: <PRD URL>" on <date> at <time>`

`/remind` reads the time in the user's Slack time zone. Convert the confirmed time to that zone, or tell the user which zone the command assumes.
