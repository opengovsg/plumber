# infer-mock-types

Adds type parameters to `vi.fn()` mocks flagged by `vitest/require-mock-type-parameters`, for example `vi.fn<typeof import('@/helpers/logger')['default']['warn']>()`.

## Run

From the repo root, after `nvm use`:

```sh
node tools/codemods/infer-mock-types/run.mjs                    # all packages with tests
node tools/codemods/infer-mock-types/run.mjs packages/backend   # one package
node tools/codemods/infer-mock-types/run.mjs --report           # classify mocks, change nothing
```

Review the diff and run the test suites afterwards. Type parameters do not change runtime behaviour, but the formatter rewraps the edited files.

## How it picks a type

It runs a TypeScript language service over each package's `tsconfig.json` and tries, in order:

1. **The mock's position.** A property of `vi.mock(import('m'), () => ({ ... }))` or of `{ ... } as T` takes the type at that property path. This works even when the `vi.mock` overload fails to resolve.
2. **Where the mock is used.** A mock in `vi.hoisted` or a local `const` takes the contextual type of its first reference in a typed position.
3. **The implementation.** `vi.fn(impl)` takes the type of `impl`.

It writes a short signature when every name in it resolves at the mock. Otherwise it writes a `typeof import(...)` query, which needs no extra import and follows the real function's signature.

## Why some mocks stay untyped

- **No type exists.** Hand-built fakes, such as fake query builders or fake HTTP clients, have no declared type to infer.
- **The type would not fit the test.** An explicit type also checks the values a test gives the mock, such as `mockResolvedValue({ id })` for a function that returns a full model. The runner typechecks after each pass and leaves those mocks untyped until no new type errors remain.
- **The type would break other lint rules.** Types containing `any`, `unknown`, `object`, `{}` or `Function` are rejected.
- **The type is too long to write.** It has no shorter `typeof import(...)` form.
