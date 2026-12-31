# Tiles

User guide: <https://guide.plumber.gov.sg/user-guides/actions/tiles>

API docs:

- None for a third party. Rows live in Plumber's own databases.
- DynamoDB filter functions: <https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Expressions.OperatorsAndFunctions.html>

Read first:

- [Tiles by Plumber](https://app.notion.com/p/opengov/Tiles-by-Plumber-a0253454d4cc4f55940399d358f21bd7) (2023): why rows are apart from metadata. Its row format, `t_` and `r_` id prefixes and `user_id` ownership are stale. New Tiles no longer use DynamoDB.
- [Tiles v2](https://app.notion.com/p/opengov/Tiles-v2-22c77dbba78880adafd4f71bd28dc78b): why Postgres replaced DynamoDB for new Tiles, in its Benchmarking page. The migration steps in its Release Plan are stale. PRs #2382 to #2479 replace them.
- [Password Protected Tiles](https://app.notion.com/p/opengov/Password-Protected-Tiles-31a77dbba7888033bee3dcf36a480918): public view links. It covers the Tile page, not the pipe actions. Its mutation names, password rules and rate limit are stale.

App key: `tiles`.

## App

A Tile is a table that a user manages inside Plumber. The app has four actions and no triggers. They create, find and update rows. No action deletes a row or changes columns.

Each Tile stores its rows in one database, named by `table_metadata.db`:

- `pg`: one Postgres table per Tile, in a separate Tiles database. Every new Tile uses it (`graphql/mutations/tiles/create-table.ts`, `services/mcp/create-tile.ts`, `helpers/template-data/tiles.ts`).
- `ddb`: one shared DynamoDB table, for older Tiles. It is the column default (`db/migrations/20250506071427_add_table_metadata_db_column.ts`).

A migration from `ddb` to `pg` is in progress. Support both until no `ddb` Tile remains.

Tile names, columns and collaborators live in the main Postgres database for both.

### Rules

- Keep every key and path under "Breaking changes". Saved pipes, templates and later steps reference them by name.
- Reach rows only through `getTableOperations(table.db)` (`models/tiles/factory.ts`). Run a behavior change against both databases. The action tests do this with `describe.each`.
- Call `assertTileAccess` in every action before reading or writing rows (`common/assert-tile-access.ts`).
- Call `assertStepTileAccess` wherever new code saves or tests a Tiles step (`helpers/assert-step-tile-access.ts`). It checks the acting user, not the pipe owner. `updateStep` checks the same access through `addFlowTableConnection`.
- Identify columns by id, never by name. Two columns can share a name, and a rename keeps the id.
- Never reject an empty-string filter value. An unanswered optional form field resolves to one (`models/tiles/__tests__/table-row-filters.critical.itest.ts`).
- Keep the `RetriableError` rethrow in `actions/update-row/index.ts`. Wrapping it in a `StepError` stops the retry.
- Keep `inputSource: 'tiles'` in find multiple rows output. For-each reads it to add the Row ID variable (`apps/toolbox/common/get-for-each-variables.ts`).
- Keep `tableRowDataSchema` accepting strings, numbers and `null` (`actions/find-multiple-rows/schema.ts`). For-each imports it. DynamoDB returns numbers and Postgres returns `null` for an unset cell.
- Two operator checks exist. `validateFilterOperators` rejects any unsupported operator. `validateDynamoDbFilterOperators` accepts one when a supported filter uses the same column, so existing pipes keep running (`common/validate-filters.ts`).
- `TableRowFilterOperator` is separate from the toolbox conditions. Its `begins` and `contains` ignore case on Postgres. The toolbox ones do not.

### Breaking changes

- Action keys: `createTileRow`, `findSingleRow`, `findMultipleRows`, `updateSingleRow`. Templates use all four (`helpers/template-data/index.ts`). Setup guides use all but `findMultipleRows` (`packages/shared/src/setup-guides.ts`).
- Parameter keys: `tableId`, `rowData[].columnId`, `rowData[].cellValue`, `rowData[].operator`, `rowId`, `filters[].columnId`, `filters[].operator`, `filters[].value`, `returnLastRow`, `returnLastRowFirst`.
- Filter operator values: `equals`, `gt`, `gte`, `lt`, `lte`, `begins`, `contains`, `empty` (`models/tiles/types.ts`).
- Update operator values: `set`, `add`, `subtract`. Older steps have no `operator`, which means `set`.
- `tableId` is the analytics `resource_parameter` for all four actions (`packages/backend-analytics/data/action-catalog.csv`).
- `tableId` also acts as the shared connection id in `flow_connections` (`helpers/get-shared-connection-details.ts`).
- Each action below lists its output paths. Column values sit at `row.<columnId>`.
- `rowId` output has the metadata type `tile_row_id`. The Row ID field of `updateSingleRow` offers only variables of that type.
- `rowId` is a UUID in DynamoDB and a ULID in Postgres. Some `updateSingleRow` steps hold a typed Row ID, so a migration must keep existing ids.
- Adding a third sub-field to `rowData` in `createTileRow` breaks the `list_columns` MCP tool (`services/mcp/list-columns.ts`).

### Auth and hosts

- No connection and no third-party host. Access comes from `table_collaborators`, with roles `owner`, `editor` and `viewer`.
- A run uses the current pipe owner's access. It needs `owner` or `editor`, for lookups too.
- Each action checks access on every attempt. Removing the pipe owner from a Tile fails the next run.
- A test run also checks the user who started it, when that user is not the pipe owner.
- Test runs check that user before the step starts. A refusal there leaves the shared test result unchanged (`graphql/mutations/execute-step.ts`, `services/mcp/execute-step.ts`).
- Saving a Tile in the editor makes the pipe owner a Tile editor. Each pipe collaborator gets their pipe role on the Tile. Existing higher roles stay (`helpers/add-flow-connection.ts`). Adding or changing a pipe collaborator does the same (`graphql/mutations/upsert-flow-collaborator.ts`).
- Removing a pipe collaborator leaves that Tile role in place (`graphql/mutations/delete-flow-collaborator.ts`). The team accepts this. Remove the role on the Tile itself.
- Accepting a pipe transfer makes the new owner a Tile editor. The Tile keeps its owner. The transfer fails if the old owner can no longer edit the Tile (`graphql/mutations/update-flow-transfer-status.ts`).
- A pipe copied by a collaborator loses `tableId` and every `columnId` (`helpers/sanitize-collaborator-duplicated-step.ts`).
- A pipe made from a template gets one new Tile for each source Tile. Steps that shared a source Tile share the new one (`helpers/templatize-tiles-steps.ts`).

### Limits

- Tiles has its own action queue. Only `findSingleRow` jobs use groups, one at a time for each Tile (`queue/index.ts`). It protects DynamoDB, where a lookup reads the whole Tile by default.
- The other three actions share the queue without a group. Worker concurrency is `WORKER_CONCURRENCY.tiles` (`config/workers.ts`).
- An admin can raise the group limit for one Tile. The group id is `<tableId>-findSingleRow` (`graphql/admin/mutations/set-group-concurrency.ts`).
- `findMultipleRows` returns at most `FIND_MULTIPLE_ROWS_LIMIT` rows (`common/constants.ts`). It drops the rest with no error. This is intended, and the field description tells the user.
- An admin can set `config.adminOverride.tileScanLimit` on a find step, in the database. It cuts DynamoDB read cost for a busy pipe on a large Tile. No default exists.
- On DynamoDB it counts rows read before filtering, so a match past the limit is not found. On Postgres it counts matching rows. `rowsFound` counts only matches within the limit.
- The code sets no maximum row count, column count or cell size. The user guide advises at most 200,000 rows for Tiles created after 1 Sep 2025.
- DynamoDB rejects a row over 400 KB. The step fails with `Item size has exceeded the maximum allowed size`.

### Errors

| Cause | Step error or details | `kind` | Retried |
| --- | --- | --- | --- |
| Tile deleted | `Tile not found` | config | No |
| Pipe owner or tester cannot edit the Tile | `You do not have sufficient permissions for this tile` | config | No |
| `createTileRow` names a deleted column | `Invalid column ID(s)` | config | No |
| A filter names a deleted column, or has an unsupported operator | `Invalid filters` | config | No |
| `findSingleRow` match deleted between its two reads | `Row not found` | config | No |
| `updateSingleRow` has no `tableId` | `Tile is required` | config | No |
| Another action has no `tableId` | A raw query error | internal | No |
| Add or subtract value is not a number | `Unable to update row` | config | No |
| DynamoDB cell to add to or subtract from is text, blank or `null` | `Failed to update row`, `You can only add or subtract numbers, please check your values.` | internal | No |
| DynamoDB `Throughput exceeds the current capacity` | That message | internal | Yes, step delay |
| Any other error while `updateSingleRow` writes the row | `Failed to update row`, with the database message | internal | No |
| Any other database error elsewhere | The database message | internal | No |

- A `StepError` shows its name to the user. Any other error shows `We could not test this step`, with the message under the error details.
- `handleDynamoDBError` retries that one throughput message only (`models/tiles/dynamodb/helpers.ts`). Every other DynamoDB error fails at once.
- No Postgres error retries, including a lost connection.
- `Invalid filters` always blames missing columns, even for a bad operator.
- Checks run in this order: Tile exists, access, columns or filters.
- A refused editor save or test run returns a GraphQL error with the same permission text. AI Builder tools return `You do not have permission to use this Tile in the step`.

### Data and logging

- Any cell can hold PII. Users choose what each column stores.
- `dataIn` stores computed row values and filter values. `dataOut` stores the action output, with every returned cell.
- `dataOut` keeps a snapshot. Editing or deleting the row later does not change it.
- `Invalid filters` logs the execution id, the step id, and the bad column id or operator. It logs no filter value.
- Deleting a Tile is a soft delete. Its rows stay in the row database. This is intended (`graphql/mutations/tiles/delete-table.ts`).
- Deleting a column drops its cells on Postgres. DynamoDB keeps them, so return only current column ids (`stripInvalidKeys`).
- Keep row values and filter values out of logs.

### Flags, dependencies, and tests

- No LaunchDarkly flag names this app.
- `toolbox` `forEach` loops over `findMultipleRows` output. It rejects a table over `FOR_EACH_MAX_COLUMNS`, even with no rows (`apps/toolbox/common/constants.ts`).
- Postman renders the same output as an email table, with its own row and column limits (`packages/shared/src/table-variable.ts`).
- The editor previews and validates that output with its own schema (`packages/frontend/src/components/VariablesList/schema.ts`). Change both schemas together.
- AI Builder creates Tiles and columns through `services/mcp/create-tile.ts` and `services/mcp/add-tile-columns.ts`.
- Business-critical tests: `__tests__/business-rules.critical.itest.ts` runs rules 2 to 7 on both databases. It lists all seven rules.
- Business-critical tests outside this app:
  - `graphql/__tests__/mutations/tile-step-access.critical.itest.ts`: a user can only save or test a Tiles step on a Tile they own or edit.
  - `graphql/__tests__/mutations/tiles/verify-table-view-password.critical.itest.ts`: password attempts on a public view link.
  - `models/tiles/__tests__/table-row-filters.critical.itest.ts`: an empty-string filter value runs. A missing value throws on Postgres for `equals`, `gt`, `gte`, `lt` and `lte`.

### Dynamic data

- `listTables`: Tiles the user owns or edits, newest first. The value is the Tile id.
- `listColumns`: columns of `parameters.tableId`, in Tile order. The value is the column id. It returns an empty list with no Tile selected.
- A pipe editor's lists use the editor's own access. For a pipe viewer, `listTables` shows only Tiles shared with the pipe (`services/dynamic-data.ts`).

## Actions

### createTileRow

- Inserts one row. Output: `rowId`, `row.<columnId>`.
- Postgres output holds every column as text, with `null` for unset ones. DynamoDB output holds only the columns in the step.
- DynamoDB stores numeric text as numbers, so `007` becomes `7`. Numbers beyond the safe integer range stay text (`autoMarshallNumberStrings` in `models/tiles/dynamodb/helpers.ts`).
- One deleted column fails the whole step. `updateSingleRow` skips a deleted column with no error, and `updated` stays `true`. Keep both behaviors, because running pipes depend on them.
- No write action checks for an earlier write. A job that runs again after a worker crash can repeat its write.

### findSingleRow

- Finds the oldest matching row, or the newest when `returnLastRow` is true. See "Lookup conditions".
- Output: `rowsFound`, `rowId`, `row.<columnId>`.
- `rowsFound` counts every match, not just the returned row. A `tileScanLimit` caps it.
- On DynamoDB, a match with no value in any current column has no `row` key.
- No match succeeds with `rowsFound: 0`, `rowId: ' '` and every column as `''`. The space is deliberate, so the editor shows a solid pill.

### findMultipleRows

- Output: `rowsFound`, `data.rows[].rowId`, `data.rows[].data.<columnId>`, `data.columns[].id`, `data.columns[].name`, `data.columns[].value`, `data.inputSource`.
- `rowsFound` counts returned rows, so it never exceeds the cap.
- `data.columns[].value` is the path `data.rows.*.data.<columnId>`.
- A blank DynamoDB cell is `''` or has no key. A blank Postgres cell is `''` or `null`.
- `returnLastRowFirst` changes which rows survive the cap, not only their order.
- No match succeeds with `rowsFound: 0` and an empty `data.rows`. A for-each on it runs no iterations and stops the execution.

### updateSingleRow

- Changes only the columns in `rowData`. Output: `rowId`, `row.<columnId>`, `updated`.
- `row` holds the full row after the update. Numeric text becomes a number in the output on both databases (`autoMarshallNumberStrings`).
- A blank or unknown `rowId` succeeds with `{ updated: false }` and no other key. A lookup that found nothing therefore does not fail the pipe.
- Exception: a non-numeric `add` or `subtract` value on an existing column fails the step before the row lookup, unless `rowId` is `''`. A find step with no match outputs such a value, `''`, for every column.
- `add` and `subtract` run atomically in the database.
- On Postgres, if any cell to add to or subtract from is blank or not a plain number, no column updates, `set` columns included. The step succeeds with `{ updated: false }`. This is a known quirk. Keep it.
- On DynamoDB, a missing cell counts as `0`. A blank or text cell fails the step.
- Postgres adds in double precision, so `0.1 + 0.2` stores `0.30000000000000004`.

### Lookup conditions (both find actions)

- All conditions must match. There is no OR.
- An empty `filters` list matches every row.
- Postgres treats a condition value or stored cell with a leading zero, such as `007`, as text. DynamoDB treats it as `7`.

| Operator | Postgres | DynamoDB |
| --- | --- | --- |
| `equals` | Exact text, case-sensitive. `1` does not match `1.0` | Case-sensitive. Numeric text compares as a number |
| `contains`, `begins` | Ignores case. `%` and `_` in the value act as wildcards | Case-sensitive. Never matches a cell stored as a number |
| `gt`, `gte`, `lt`, `lte` with a number | Compares numerically and skips non-numeric cells | Compares numerically and skips text cells |
| `gt`, `gte`, `lt`, `lte` with text | Compares as text, numeric cells included | Compares as text and skips number cells |
| `empty` | `''` or `null` | `''`, `null` or a missing key |

- Dates compare as text, so only year-first dates such as `2026-01-31` sort correctly.
- `equals` with an empty value matches only `''`, not an unset cell. `empty` matches both.
- Postgres orders by `rowId`, a ULID. DynamoDB orders by `createdAt`. Editing a row does not move it.
- On Postgres, rows created by separate steps in the same millisecond can sort in either order. Rows imported in one batch keep their order.
- DynamoDB lookups are eventually consistent. A lookup right after a create or update can miss the change.

## Triggers

None.

## Unresolved

- Unknown: the text sort order (collation) of the production Tiles database. It decides `gt` and `lt` on text.
