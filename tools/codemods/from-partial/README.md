# from-partial

Rewrites test `value as unknown as T` chains flagged by `anti-slop/no-chained-type-assertions` to `fromPartial<T>(value)` from [`@total-typescript/shoehorn`](https://www.npmjs.com/package/@total-typescript/shoehorn).

`fromPartial` still checks the value against a deep partial of `T`, so a typo or a wrong field type fails typecheck. A double cast accepts anything.

## Run

From the repo root, after `nvm use`:

```sh
node tools/codemods/from-partial/run.mjs                    # all packages with tests
node tools/codemods/from-partial/run.mjs packages/backend   # one package
```

Each package needs `@total-typescript/shoehorn` as a dev dependency. Review the diff and run the test suites afterwards. `fromPartial` returns its argument, so runtime behaviour does not change.

It only edits test files: `*.test.ts(x)`, `*.itest.ts(x)`, and files under `__tests__/` or `test/`.

## How it works

1. Runs oxlint and collects the flagged chains in test files.
2. Rewrites each chain and adds a `fromPartial` import to the file's leading import block.
3. Typechecks each package and compares the errors with a baseline taken before the rewrite.
4. Leaves a chain unchanged when a new error falls inside it, then repeats from step 2 until no new errors remain.

A report of rewritten and unchanged chains is written to `$TMPDIR/from-partial-report.json`.

## Why some chains stay unchanged

- **The value is not a partial of `T`.** The test passes deliberately wrong data, or a fake whose shape differs from `T`. Use `fromAny` or fix the test by hand.
- **The value is `null`, `undefined` or a literal.** It is not a mock object.
- **It is inside a `vi.mock`, `vi.doMock` or `vi.hoisted` callback.** Vitest hoists these above the imports, so the callback cannot use an imported `fromPartial`.
- **The target is `any`.** `fromPartial<any>` adds nothing.
