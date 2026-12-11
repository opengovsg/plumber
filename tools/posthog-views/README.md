# PostHog views

The SQL of every PostHog view that Plumber analytics reads lives here, with what PostHog knows about it. `pnpm run views:push` makes PostHog match it. Nobody edits these views, joins or descriptions in PostHog by hand.

```
views.json              # name, description and refresh cadence of each view
views/<name>.sql        # the view's HogQL
catalog.json            # joins, column notes and event descriptions
```

## How PostHog reads the export

1. **Imported tables.** One managed Amazon S3 source, `plumber_prod_silver`, imports every silver folder into PostHog as its own table. HogQL names them `amazons3.plumber_prod_silver.<table>`. PostHog bills every row synced.
2. **Views.** Saved queries over the imported tables, kept here. Dashboards and agents read the views, never the imported tables.

PostHog never reads `bronze/`. The reader key can read only `silver/`.

IMPORTANT: the views read `plumber_prod_silver`. Push only after its first sync holds every table they name: the change files (#2730 to #2732), the execution tables (#2677, #2692, #2679) and `pipeline_status` (#2734). PostHog checks each table a view names, and the script stops at the first failure after earlier views have changed.

### Reading the imported tables

- **Change tables** (`dim_user`, `flow_stage`, `flow_step`, `flow_transfer`, `flow_access`) hold one row per key per day file. A view keeps each key's row with the latest `day`, then the latest `updated_at`, with `ORDER BY ... LIMIT 1 BY`.
  - IMPORTANT: never use `argMax` for this. It skips NULL values, so it keeps a value the latest row cleared, such as `published_at` after an unpublish.
- **`flow_ai_suggestion`** holds a pipe's whole list in each day file. A view keeps the rows of each pipe's latest `day`.
- **Rewritten files.** Execution days are written provisionally, then rewritten as final under the same key. `action_catalog` and `pipeline_status` rewrite `current.parquet` each night. A view keeps only the newest import of each file, by `_file_name` and `_file_modified_at`.

## Import the silver folders

Do this once, in the PostHog UI. The script never sees S3 credentials.

1. Open **Sources**, then **New source**, then **Amazon S3**.
2. Description and table name prefix: `plumber_prod_silver`. Prefixes must be unique, and every environment shares one PostHog project.
3. Files URL: `s3://plumber-prod-analytics-bucket-private-848993e/silver/*/*.parquet`. The glob gives one table per folder and matches a full copy's part files.
4. Access keys: the production stack outputs `analyticsPosthogReaderAccessKeyId` and `analyticsPosthogReaderSecretAccessKey`. In `plumber-infra`, read the secret with `pulumi stack output analyticsPosthogReaderSecretAccessKey --stack production --show-secrets`.
5. File format: Parquet.
6. Sync method: incremental on `_file_modified_at` for every table, so each sync imports only new and rewritten files.
7. Sync frequency: daily, anchored at 03:00 Asia/Singapore, after the nightly export.

A new source syncs free for its first 7 days. Delete each folder's old `current.parquet` once its views read the day files.

## Push the views

1. Create a PostHog personal API key with the `warehouse_view` and `event_definition` read and write scopes.
2. Add it to your 1Password dev environment as `POSTHOG_PERSONAL_API_KEY`.
3. Run `pnpm run views:push`. It lists what would change and writes nothing.
4. Run `pnpm run views:push --apply` to write. Add `--only <view>` to push one view.

The script creates missing views, updates changed SQL or descriptions, and materializes or reschedules views to match `views.json`. It then applies `catalog.json`.

- IMPORTANT: it never unmaterializes or deletes a view, and never deletes a join. Either breaks insights that read it, so do it in the UI.
- PostHog anchors a daily refresh to when the view was first materialized. Materialize a view after its tables' syncs finish, so its refresh reads fresh data.

## Add a view

1. Add an entry to `views.json` and its SQL to `views/<name>.sql`. Names start with `plumber_`.
2. Write a `description` that says what one row is, what the view leaves out, and when to use it. PostHog shows it to people and agents.
3. Views read the imported tables or other views. List a view after every view it reads, since the script creates them in order.
4. Run `pnpm --filter @plumber/posthog-views run test`, then push.

## Teach PostHog the data

`catalog.json` holds what PostHog's AI and people need to read the views correctly.

- **joins**: each adds a field to a table, so a query can write `events.plumber_user.agency` instead of a join. `distinct_id` is the Plumber user id once a user logs in. Editor events carry `flow_id` and `step_id` from v1.119.0.
- **columns**: a note per view column, for meanings the name does not give. The view's own description stays in `views.json`.
- **events**: the description of each event PostHog shows in its data management page. The script warns about an event PostHog has not seen yet, and describes it on a later push.

`--only <view>` pushes that view's joins and column notes, and no event descriptions.

PostHog accepts certifications, table relationships and metrics only as proposals. A person with the `data_catalog_approval` scope approves them in PostHog, so they are not in `catalog.json`.

## Check a view before its tables exist

Run the view through PostHog's SQL API with each `amazons3.plumber_prod_silver` table swapped for a subquery of the same columns. Put the views it reads in a `WITH` clause. Each view on this branch compiled that way on 2 Dec 2026, against the test sources and literal rows.
