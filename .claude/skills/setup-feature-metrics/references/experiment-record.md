# Experiment record

The skill keeps one JSON file per flag at `experiments/<flag-key>.json` in the repo root. Step 6 writes it after the plan is approved. Step 7 adds the links.

## File name

`<flag-key>` is the flag key in kebab case: lowercase, with spaces, underscores and camelCase boundaries turned into hyphens. For example, `aiStepSuggestions` becomes `ai-step-suggestions.json`. Create the directory if it is missing.

## Step 6: write the record

```json
{
  "slug": "<slug>",
  "metric": "<the approved primary metric>",
  "flagKey": "<the exact flag key, or the slug when none existed>",
  "prdUrl": "<the PRD page URL>"
}
```

If the file already exists, read it first:

- When its `flagKey` differs from the selected key, two flags share one kebab-case name. Keep the file as it is. Ask the user for a distinct file name.
- When its `flagKey` matches, this is a rerun. Replace `slug`, `metric`, `flagKey` and `prdUrl`, and remove `dashboardUrl` and `metrics` from the earlier run, so old links never sit beside a new metric. Keep `linearIssueUrl`, so step 7 updates that issue instead of creating a second one. Keep any other fields.

## Step 7: add the links

When the PostHog writer returns, add the dashboard link and every metric insight link. Keep the existing fields, and replace any links from an earlier run:

```json
{
  "dashboardUrl": "<dashboard URL>",
  "metrics": [
    {
      "role": "primary",
      "name": "<Feature>: <metric>",
      "url": "<insight URL>"
    },
    { "role": "adoption", "name": "...", "url": "..." },
    { "role": "guardrail", "name": "...", "url": "..." }
  ]
}
```

List every object the writer marked **created**, **updated** or **reused**. Leave out objects marked **failed**, and leave a metric out when it has no insight, for example a metric measured in Postgres. Write only URLs the writer returned. Without a PostHog tool, leave the links out and say so in the report.

## Step 7: add the decision issue

Add `"linearIssueUrl": "<issue URL>"` once the Linear issue exists, or keep the existing one after an update. Leave it out when the reminder went to Slack.
