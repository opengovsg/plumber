# PostHog views

The SQL of every PostHog view that Plumber analytics reads lives here. `pnpm run views:push` makes PostHog match it. Nobody edits these views in PostHog by hand.

```
views.json              # name, description and refresh cadence of each view
views/<name>.sql        # the view's HogQL
```

## Push the views

1. Create a PostHog personal API key with the data warehouse view read and write scopes.
2. Add it to your 1Password dev environment as `POSTHOG_PERSONAL_API_KEY`.
3. Run `pnpm run views:push`. It lists what would change and writes nothing.
4. Run `pnpm run views:push -- --apply` to write. Add `--only <view>` to push one view.

The script creates missing views, updates changed SQL or descriptions, and materializes or reschedules views to match `views.json`.

- IMPORTANT: it never unmaterializes or deletes a view. Either drops a table that dashboards may read, so do it in the UI.
- PostHog anchors a daily refresh to when the view was first materialized. Materialize a view after its tables' syncs finish, so its refresh reads fresh data.

## Add a view

1. Add an entry to `views.json` and its SQL to `views/<name>.sql`. Names start with `plumber_`.
2. Write a `description` that says what one row is, what the view leaves out, and when to use it. PostHog shows it to people and agents.
3. Views read the imported tables or other views. List a view after every view it reads, since the script creates them in order.
4. Run `pnpm --filter @plumber/posthog-views run test`, then push.
