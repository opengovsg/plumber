# Toolbox

User guide: <https://guide.plumber.gov.sg/user-guides/actions/toolbox>

API docs:

- None. The app calls no third party. The action worker and step mutations run its control flow.

Read first:

- [If-Then (fka Branches / Paths)](https://app.notion.com/p/opengov/If-Then-fka-Branches-Paths-4eb59c856a1c45db8f55e4a49e0760b0) (2023): the V1 depth engine. Its `setNextStep` callback, cached jump-to parameter and "Built-ins" app name are stale.
- [If-Then-Then + For-Each-Then](https://app.notion.com/p/opengov/If-Then-Then-For-Each-Then-38d77dbba78880c09e65c6f09f7160fd): the V2 `endStepId` design matches the code. The For-Each-Then design for steps after a loop is not built.

App key: `toolbox`.

## App

Three control-flow actions. `ifThen` ("If") skips a block of steps when its conditions fail. `onlyContinueIf` stops or skips later steps. `forEach` ("Repeat for each item") runs every later step once per item. Each action stores its output and may return a routing command. The engine in `services/action.ts` acts on the command.

### Rules

- Keep every key under "Breaking changes". Saved pipes, templates and later steps reference them by name.
- Treat `config.endStepId` as server-owned. Create accepts only the sentinel `self` (`common/validate-end-step.ts`).
- Update accepts an `endStepId` only after `validateEndStepWrite` (`actions/if-then/infra/handle-update-step.ts`). Duplication strips copied markers and remaps them.
- An if-then V2 block is the range `(ifThen, endStep]`. `Object.hasOwn(config, 'endStepId')` marks V2, not the value (`common/constants.ts`).
- Blocks never nest or overlap. A block never contains an `mrfSubmission` or crosses an MRF rejection branch (`checkEndStepWrite` in `common/validate-end-step.ts`).
- A rejected marker write throws a plain `Error` and rolls back the mutation. The editor prevents these, so one means a bug.
- Delete and reorder repair markers instead of rejecting. A repair only shrinks a block or keeps it on a member.
- Deleting a V2 if-then deletes its whole block (`expandIfThenBlockDeletions` in `actions/if-then/infra/end-step-utils.ts`).
- Create, delete and reorder pin other V1 if-then blocks to their derived extent (`upgradeIfThenV1Blocks`). V1 blocks have no marker and use `parameters.depth`.
- The upgrade deletes blank placeholder steps inside a V1 block, then reloads positions (`common/validate-end-step.ts`).
- Delete skips the steps being deleted. Add after block pins its own block before upgrading the rest (`graphql/mutations/create-step.ts`).
- Keep V1 skip logic byte-identical. Legacy pipes run `getIfThenV1StepIdToSkipTo` verbatim (`common/get-step-id-to-skip-to.ts`).
- The `stepTransformer` migrates V1 conditions by `Step.version` on every `Step.$afterFind` read (`common/transform-step-parameters.ts`). Stored rows keep the old shape. Block routing depends on `config.endStepId` instead.
- V1 if-then rows were AND-ed. The migration keeps them in one group, so they stay AND-ed.
- AI Builder and MCP size new If blocks from `ifThenChildCount`, because unsaved steps have no `endStepId` (`getIfThenChildCount` in `graphql/mutations/ai/schemas/actions.zod.ts`). Without it, a block runs to the next If.
- Two meanings of `isLastStep`. `getStepContext` marks the highest step in the branch, but only when exactly one for-each is in that branch (`helpers/compute-for-each-parameters.ts`).
- `metadata.isLastStep` also turns true on any `stop-execution` inside a for-each loop (`services/helpers/get-for-each-metadata.ts`). It ends that iteration.
- Follow the `third-party` rule in `.claude/rules/backend.md` for a failure an earlier step caused. Current kinds are under "Errors".

### Breaking changes

- Action keys: `ifThen`, `onlyContinueIf`, `forEach` (`common/constants.ts`).
- `ifThen` parameters: `branchName`, `depth` (hidden, V1 only), `conditions`. `branchName` is a display label only. No run-time code reads it.
- `conditions` is a list of groups. Each group has `rows` of `{ field, is, condition, text }`. `text` holds the value, for legacy reasons.
- `is` values: `is`, `not`. `condition` values: `equals`, `empty`, `contains`, `gt`, `gte`, `lt`, `lte`, `before`, `after`, `begins` (`common/get-condition-args.ts`).
- V1 `onlyContinueIf` stored one root row (`field`, `is`, `condition`, `text`). The transformer wraps it into one group.
- `forEach` parameter: `items`. The editor selects one variable. A draft may omit `items` or store `null`.
- Step config key: `endStepId` on V2 if-then steps.
- `ifThen` output: `{ isConditionMet }`. `onlyContinueIf` output: `{ result }`. MRF sub-triggers read both (`didConditionalStepSkip` in `common/block-execution.ts`).
- `forEach` output (`actions/for-each/index.ts`):
  - `iteration`: the literal `__ITERATION__`. Variables resolve it to the 1-based item number.
  - `iterations`: item count. `inputSource`: `string-array`, `tiles`, `m365-excel` or `formsg-table`.
  - Checkboxes: `items` is the string list. `item` is `items.__ITERATION__`.
  - Tables: `items.rows[].data.<columnId>`, `items.rows[].rowId` (Tiles only).
  - Saved variables reference `items.columns.<columnId>.value`. It holds the path `items.rows.__ITERATION__.data.<columnId>`. Tiles also has `items.columns.rowId.value`.
  - `items.columns.<index>.value` duplicates each column for pipes saved under the old format (`common/get-for-each-variables.ts`). A real column id wins a collision. The variable list labels them `(Fix me)` (`actions/for-each/get-data-out-metadata.ts`).

### Auth and hosts

- No connection and no outbound host.

### Limits

- Conditions: at most 10 groups and 10 rows per group (`common/condition-group-limits.ts`). The editor and `validateStepParameters` share the caps.
- For-each: at most 500 items (`FOR_EACH_MAX_ITERATIONS`). Extra items and rows are dropped with no error (`actions/for-each/schema.ts`). The cap matches Tiles and Excel, which fetch at most 500 rows (`apps/tiles/actions/find-multiple-rows`, `apps/m365-excel/actions/get-table-rows`).
- For-each: at most 500 table columns (`FOR_EACH_MAX_COLUMNS`). More fails the step with `config`.
- Iteration `i` is enqueued with a delay of `(i - 1) * 2000` ms (`services/action.ts`). The 500th item has a delay of 998 seconds.
- Toolbox has no queue. Its steps use the main action queue, grouped by pipe (`queues/action.ts`). Concurrency comes from `config/workers.ts`.
- Iterations run in parallel. Steps within one iteration run in order. Iterations can overlap and finish in any order.
- One for-each per pipe, or one in the main flow plus one in an MRF rejection branch. Publish rejects more (`services/flow/update-flow-status.ts`).
- The editor offers for-each only as the last step, outside any block, and blocks a delay inside its loop (`frontend/src/components/FlowStepConfigurationModal/hooks/useIsAppSelectable.ts`). These shapes are not supported.
- No toolbox error retries. Each `StepError` has no `HttpError` cause (`helpers/actions/handle-failed-step-and-throw.ts`).

### Errors

Step errors (`common/condition-is-true.ts`, `common/evaluate-condition-groups.ts`, `actions/for-each/index.ts`, `services/action.ts`):

| Action | Cause | User sees | `kind` |
| --- | --- | --- | --- |
| ifThen, onlyContinueIf | `gt`/`gte`/`lt`/`lte` on a non-number | `Error in condition group N: Non-number used in field (or value) for comparison` | config |
| ifThen, onlyContinueIf | `before`/`after` on an unparseable date | `Error in condition group N: Invalid date used in field (or value) for comparison` | config |
| ifThen, onlyContinueIf | `contains`/`begins` with a null side | `Error in condition group N: Cannot use "contains" condition with a null field or value`, or `"begins"` | config |
| ifThen, onlyContinueIf | Unknown operator, or any other throw in a group | `Error in condition group N: <message>` | internal |
| ifThen | Own step missing from the flow | `Step <id> not found in its own flow's steps` | internal |
| ifThen, onlyContinueIf | Dangling or backward `endStepId` | Plain `Error`. Logs `if-then-dangling-end-step` or `if-then-end-step-before-self` | internal |
| forEach | Over 500 columns | `Your table has more than 500 columns` | config |
| forEach | Input missing or blank, unparseable, or not a list or table. In a test run, an empty checkbox list | `Invalid input list` | config |
| forEach | Processing a parsed input throws | `Invalid input list`. Logs `for-each-process-input-failed` | internal |
| forEach | Live run inside an iteration, or two for-each in its branch | `Only one "Repeat for each item" step is allowed` | config |

- Condition errors share the solution `Check that the condition has been configured properly.`
- Groups short-circuit. A broken row in a group after a passing group never throws.
- Iteration enqueue failure throws `UnrecoverableError` and logs `for-each-enqueue-failed`.

Editor and publish errors:

- Over the condition caps: `BadUserInputError`, for example `There can be at most 10 OR-groups.`
- For-each `items` with no variable in it: `For each input must be a variable` (`actions/for-each/schema.ts`, `helpers/check-step-parameters.ts`).
- Publish with an empty block: `Cannot publish: an If-then block has no steps. Add a step inside it or remove the block.`
- Publish with any other bad marker: `Cannot publish: an If-then block is misconfigured. Contact Plumber support to resolve this.`
- Both block errors log `publish-invalid-end-step`.
- Publish with too many for-each: `Flow must have exactly one for-each step.`
- These three throw plain `Error`. GraphQL prefixes them with `An error has occurred: ` (`helpers/graphql-instance.ts`).

### Data and logging

- Condition steps store computed parameters as `dataIn`. Field values can hold PII from earlier steps.
- For-each stores the computed input in `dataIn` and every item, up to 500 rows, in its `dataOut`. Rows can hold PII from Tiles, Excel or FormSG.
- Execution metadata `iterationStatus.iteration_N` starts as `null` for each item. The worker sets it when that item finishes (`services/helpers/get-for-each-metadata.ts`).
- Keep item and condition values out of logs.

### Flags, dependencies, and tests

- No LaunchDarkly flag names this app.
- For-each reads output from `tiles` find multiple rows, `m365-excel` get table rows and FormSG checkbox and table fields. It reuses `tableRowDataSchema` from `apps/tiles`.
- `formsg` `mrfSubmission` uses `common/block-execution.ts` to decide whether a block skipped a region.
- Engine code outside the app: `services/action.ts`, `helpers/compute-for-each-parameters.ts`, `services/helpers/get-for-each-metadata.ts`, `workers/helpers/for-each-status-manager.ts`, `workers/helpers/advance-after-step.ts`.
- Mutations outside the app: `graphql/mutations/create-step.ts`, `update-step.ts`, `update-step-positions.ts`, `duplicate-branch.ts`, `duplicate-flow.ts`, and `services/delete-steps.ts`.
- Business-critical tests:
  - `__tests__/business-rules.critical.test.ts`: rules 1 to 6 and 8.
  - `__tests__/business-rules.critical.itest.ts`: rules 1, 2, 6, 7 and 8 on a real database.
  - Rule 1: a FALSE If (V2) skips exactly its block and stops at an MRF rejection branch edge.
  - Rule 2: publishing rejects an empty block and any bad end marker.
  - Rule 3: blocks never nest, overlap, contain `mrfSubmission` or cross a rejection branch.
  - Rule 4: V1 conditions migrate with rows joined by AND in one group.
  - Rule 5: at most 10 groups and 10 rows per group, enforced on the backend.
  - Rule 6: for-each runs at most 500 items. A nested or duplicate for-each fails without fanning out.
  - Rule 7: an item that fails for good fails the execution. Partial success counts as success. A successful retry restores success once every item has succeeded.
  - Rule 8: a FALSE only-continue-if outside a block ends the execution as success. Inside a block, it skips past the block.
- Critical tests outside this app:
  - `apps/formsg/__tests__/actions/mrf-submission.critical.itest.ts`: rule 8 in an MRF pipe (FormSG rule B).
  - `models/__tests__/execution.critical.itest.ts`: the retry part of rule 7.
  - `helpers/__tests__/template-topology.critical.itest.ts` and `template-step-config.critical.test.ts`: templates keep block topology.
- Unit tests under `__tests__/` cover conditions, markers, skips and for-each parsing.

### Dynamic data

None.

## Actions

### ifThen

- TRUE follows the normal next step. FALSE jumps to the step after `endStep`, or stops when none exists (`actions/if-then/index.ts`).
- An empty block (`endStepId` is itself) falls through on FALSE. Publish rejects it (`validateFlowBlocks`).
- The next step stops at an MRF rejection branch edge (`Step.getNextStep` in `models/step/index.ts`).
- V1 FALSE finds the first later if-then at the same or lower depth. It stops if none exists or that step is in another MRF region.
- V1 branches are not exclusive. Each sibling if-then evaluates its own conditions.
- The editor creates a V2 block with `endStepId: 'self'` (`frontend/src/contexts/Editor.tsx`). The backend pins it to the new id in the same transaction.
- A step added after a V2 block's end extends the block, unless the new step is an if-then or for-each (`actions/if-then/infra/handle-create-step.ts`).
- The editor sends `previousBlockId` for Add after block. The new step lands outside the block.
- A retry re-reads the steps and re-evaluates. Nothing external repeats.

### onlyContinueIf

- TRUE continues. FALSE follows the nearest preceding if-then (`common/get-step-id-to-skip-to.ts`).
- With a V2 if-then that encloses it, FALSE jumps to the step after the block.
- With no preceding if-then, or a V2 block that ends before it, FALSE stops the execution. The execution status becomes `success` (`workers/helpers/advance-after-step.ts`).
- Inside a for-each, a stop ends only that iteration as complete.
- In an MRF pipe, a block inside a rejection branch ends at the branch edge. FALSE there stops instead of jumping into the next branch (`Step.getNextStep`).
- In an MRF pipe, a FALSE top-level only-continue-if before a stage still ends the execution as `success`. FormSG stores the stage's later submission. The stage pauses when `hasExecutionReachedMe` returns false, so no later step runs (`apps/formsg/actions/mrf-submission/index.ts`).
- Inside a V2 block, FALSE jumps past the block, so a later MRF stage still runs.
- With a preceding V1 if-then, FALSE runs the V1 search above, even from a top-level step after a block. The code keeps V1 behavior verbatim on purpose, so legacy pipes run unchanged.

### Conditions (both actions)

- A step passes when any group passes. A group passes when all its rows pass (`common/evaluate-condition-groups.ts`).
- No groups means FALSE. A group with no rows passes.
- Computed parameters arrive as strings. A variable with no value becomes `''` (`helpers/compute-parameters.ts`).
- `equals` is strict `===`. It is case-sensitive and does not trim. Keep it that way.
- `contains` and `begins` compare `toString()` values, case-sensitive.
- `gt`/`gte`/`lt`/`lte` use `Number()`. An empty string counts as `0`, so a blank field passes `lt 5`. This is known behavior.
- `before`/`after` try fixed formats such as `d/L/yyyy` and `d LLL yyyy h:mm a`, then ISO 8601 (`common/condition-is-true.ts`).
- Dates without an offset parse in Luxon's default zone, Asia/Singapore (`config/datetime.ts`).
- `empty` is true for `''`, `null` or `undefined`. `is: not` negates any operator.

### forEach

- Input is a checkbox string list, a Tiles or Excel table object, or a FormSG table JSON string. Any string input sets `inputSource` to `formsg-table`.
- Both run modes reject a blank string and accept a table with no rows. Only a test run rejects an empty checkbox list.
- A live run with zero items stops with status `success`. Tiles and Excel with no rows, an empty checkbox list and a blank FormSG table all give zero items.
- In a live run, `Invalid input list` means the input variable resolved to nothing, for example from a step that did not run. It stays `config`.
- The loop body is every later step in the same MRF branch. It has no end marker.
- A live run enqueues the next step in its branch once per item, if one exists, with `metadata.iteration` from 1. A test run enqueues nothing.
- Loop variables read successful steps outside any iteration, or in the current iteration (`services/action.ts`). Test runs resolve to item 1.
- Each iteration's last step saves `success` or `partial-success` (`workers/helpers/for-each-status-manager.ts`). `partial-success` means a step succeeded with `errorDetails`, for example blacklisted Postman recipients.
- A failed step marks its iteration `failure`. Other iterations keep running.
- When that step's job runs out of retries, `handleFailedJob` fails the execution at once (`workers/helpers/handle-failed-job.ts`).
- Otherwise the last iteration to finish decides. Any `failure` fails the execution. `success` and `partial-success` count as success.
- A later user retry turns a failed execution back to success once every iteration reports `success` or `partial-success` (`Execution.setStatus` in `models/execution/index.ts`).

## Unresolved

None.
