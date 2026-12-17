---
paths:
  - 'packages/backend/src/apps/**/*'
  - 'packages/backend-analytics/data/action-catalog.csv'
---

# Apps, triggers and actions

Every integration lives under [packages/backend/src/apps/<key>/](../../packages/backend/src/apps/) and default-exports an `IApp` (`@plumber/types`) describing metadata, `triggers`, `actions`, optional `auth`, and optional `queue`. New apps must also be registered in [packages/backend/src/apps/index.ts](../../packages/backend/src/apps/index.ts). Triggers/actions are individual modules combined via an `index.ts` array (see e.g. [packages/backend/src/apps/postman/actions/index.ts](../../packages/backend/src/apps/postman/actions/index.ts)). Static assets in each app's `assets/` are served at `/apps/<key>/assets/...` via [packages/backend/src/helpers/app-assets-handler.ts](../../packages/backend/src/helpers/app-assets-handler.ts).

IMPORTANT: An app with a user-visible action needs a `category`. It picks the app's card in the Add a step modal. Its place in `ACTION_APPS_RANKING` ([app-rankings.ts](../../packages/backend/src/apps/app-rankings.ts)) sets its order within the card. [app-categories.critical.test.ts](../../packages/backend/src/apps/__tests__/app-categories.critical.test.ts) fails when one is missing.

IMPORTANT: Analytics labels app-actions from [packages/backend-analytics/data/action-catalog.csv](../../packages/backend-analytics/data/action-catalog.csv). After adding, renaming or removing a trigger or action, regenerate it and commit the file:

```bash
pnpm --filter backend exec vitest run src/apps/__tests__/index.test.ts -u
```

The command keeps the hand-entered columns. Then fill the new row's `resource_parameter` with the argument key that names the resource the step points at (a table, file or channel, e.g. `tableId`), or `none`. Leave `launched_at` blank for the product team to fill. If you change an existing row's `resource_parameter`, bump `flowStepTable.version` in [packages/backend-analytics/src/tables/flow-step.ts](../../packages/backend-analytics/src/tables/flow-step.ts).

IMPORTANT: Analytics reads `steps.parameters` as stored, before any `stepTransformer` runs. A transformer that renames or moves an action's `resource_parameter` argument needs the same bump. A bump makes the next nightly export rewrite the whole steps table, about 705k rows synced to PostHog once, so say so in the PR.

Before changing `packages/backend/src/apps/<key>/`, read that directory's `AGENTS.md` if it has one.

A PR that changes an invariant, a limit, an error kind, an auth quirk, or a critical test updates that app's `AGENTS.md` in the same PR. A new app ships the file even when sections still say `Unknown`.
