# Introduction

Plumber is a no-code workflow automation tool. Users build "flows" out of triggers and actions provided by integrated "apps" (FormSG, Postman, M365 Excel, Slack, etc.). Flow executions are queued and run by background workers (some flow triggers run on the server).

This uses a pnpm workspaces monorepo:

- [packages/backend/](packages/backend/) — server + workers. Scoped rules: [.claude/rules/backend.md](.claude/rules/backend.md).
- [packages/frontend/](packages/frontend/) — React app. Scoped rules: [.claude/rules/frontend.md](.claude/rules/frontend.md).
- [packages/types/](packages/types/) — shared `@plumber/types` (linked via `workspace:*` deps).

Before changing `packages/backend/src/apps/<key>/`, read that directory's `AGENTS.md` if it has one.

## Language and phrasing

These rules apply to all output, including code comments and commit messages. Follow them to maintain maximum clarity and eliminate filler:

- ONE CONCEPT PER SENTENCE: Write short, direct sentences.
  - Max 20 words for instructions/procedures.
  - Max 25 words for descriptions.
  - Do NOT use semicolons or em-dashes (—). Split them into separate sentences.

- ONE TERM PER ENTITY: Do not rotate synonyms. Pick one standard name for an object or concept and use it consistently (e.g., choose "user" and do not alternate with "client" or "customer").

- NEVER REPEAT YOURSELF: State each fact or instruction once. Do not restate it in different words later in the same passage.
  - WRONG: "Not an exhaustive list — apply this to any case, not just these."
  - RIGHT: "Not an exhaustive list."

- ACTIVE VERBS ONLY: Use direct action verbs instead of normalized nouns.
  - WRONG: "Perform an analysis of the logs."
  - RIGHT: "Analyze the logs."

- NO HEDGING OR FILLER: State facts directly.
  - WRONG: "It is important to note that this configuration may potentially help improve performance."
  - RIGHT: "This configuration improves performance."

- NO MARKETING SLOP OR PHRASAL VERBS
  - Ban unprovable claims: "seamless", "robust", "powerful", "cutting-edge", "game-changing". Explain mechanics instead.
  - Ban soft conversational verbs: "spin up", "dive into", "reach out", "slot into". Use precise verbs ("create", "examine", "contact", "integrate").

## Important top-level commands

Do **not** run these yourself unless the user asks — the human runs the dev server in their own terminal.

**Node version:** `pnpm`, `npm`, `npx`, and `node` must run on the nearest `.nvmrc`
version. The Cursor hook allows the command when `node -v` already matches the
`.nvmrc` of a leading `cd` target. Otherwise start with a bare `nvm use &&`.
The hook denies a later `cd`, `pushd`, or `popd`, and any `nvm use` with a version or flag.
Claude Code runs `nvm use` in the starting directory. `packages/e2e` has a separate `.nvmrc`.
Run `nvm use` after `cd packages/e2e`.

**Human dev loop** (for context, so you understand what state the human's environment is in):

- `pnpm run setup` — one-time per session; brings up Postgres, Redis, DynamoDB, MinIO, etc. via Docker.
- `pnpm run dev` — runs backend + frontend + worker. The human re-runs / restarts this on backend changes; the frontend hot-reloads on its own.
- `pnpm run teardown` — tears the Docker services back down when the human is done.

**Secrets:** there is no `packages/backend/.env`. Never create or read one. Never run `pnpm run dev` or `pnpm run setup` either. Both fetch secrets from 1Password behind a biometric prompt that an agent cannot answer.

- `pnpm run dev:sample-env` — run this instead. It boots backend, worker and frontend on `.env-example` placeholders. Each linked worktree gets its own ports. The backend's LaunchDarkly client runs offline. To log in and use the UI, follow [docs/agents/drive-ui.md](docs/agents/drive-ui.md).
- **`dev:sample-env` cannot reach real FormSG, M365, Postman, Databricks, sgID or SSO.** Those calls fail with third-party authentication errors. That is expected, not a bug to fix.
- `lint`, `typecheck` and `migrate` need nothing. They already read `.env-example`.
- **`test:unit` needs Docker running** (`pnpm run setup`), even though it reads `.env-example` and touches no schema. Backend unit tests create real Redis clients at import time. Without Redis reachable, they retry the connection forever instead of failing fast, and the run hangs with no test output.

**Testing:**

- `pnpm test` — runs frontend tests, backend unit tests, and backend integration tests as separate Turborepo tasks (`turbo run test test:unit test:integration`).
- `pnpm --filter backend run test:unit` — runs backend unit tests only. Requires Docker (see above).
- `pnpm exec vitest path/to/file.test.ts` — single unit test file; use `-t "<pattern>"` to filter by name.
- Backend integration tests use the `.itest.ts` suffix and require Docker/testcontainers — see [.claude/rules/backend.md](.claude/rules/backend.md).

## Conventions

- **Backend test file naming**: `*.test.ts` = unit (no DB), `*.itest.ts` = integration (real Postgres/Redis/DynamoDB via testcontainers, parallel with per-worker isolation). Don't mix.
- **New backend tests**: use property-based testing with `fast-check`. Generate inputs that exercise the behaviour and assert meaningful invariants with `fc.assert`. Name unit tests `*.property.test.ts` and integration tests `*.property.itest.ts`. Create fresh mutable fixtures and reset shared mocks for each generated case. Keep fixed examples for specific regressions or integration scenarios when they communicate the requirement better. Preserve the separate naming and assertions required for business-critical tests.
- **Business-critical tests**: tests pinning down an explicit, user-specified business rule live in their own `*.critical.test.ts` / `*.critical.itest.ts` file, separate from general coverage. Give the file a header comment stating the rule(s) verbatim. A failing test there means the implementation regressed. Confirm with the user before loosening or deleting the assertion.
- **Package manager**: only use `pnpm`. Never use `npm`, `yarn`, or other package managers.
- **Installing packages**: always pass the `-E` (exact version) flag, e.g. `pnpm --filter backend add -E <package>`.
- **Data parsing & validation**: prefer **Zod** whenever parsing or validating data whose shape isn't guaranteed at compile time — HTTP/API responses, form submissions, webhook and queue payloads, env vars, and any external JSON — over hand-written type guards or ad-hoc property checks.
- **Parse, don't validate** ([article](https://lexi-lambda.github.io/blog/2019/11/05/parse-don-t-validate/)): check data once, where it enters, and return a type that holds the result.
  - Do not return a boolean (or `void`) and then re-read the same data later.
  - Make invalid states unrepresentable (e.g. a discriminated union whose `delayInMs` exists only when `retriable: true`).
  - Keep derived fields behind the class or module that owns them, so they cannot go stale (e.g. `HttpError.setRetryAfter` re-parses `retryInfo`).
  - The backend has no `strictNullChecks`, so narrow a boolean discriminant with `=== true`, not truthiness.
- **Formatting and linting**: before committing, run `pnpm run format:fix` and `pnpm run lint:fix` (auto-fixes), then `pnpm run format`, `pnpm run lint` and `pnpm run typecheck`, fixing remaining errors. Scope to the workspace you touched: backend-only changes → `pnpm --filter backend run lint:fix`; frontend-only → `pnpm --filter frontend run lint:fix`; otherwise run the root commands.
- **Production monitoring**: after completing a backend/frontend feature, offer to run the `setup-production-monitoring` skill to plan Datadog monitoring for it. For user-facing features, also offer `setup-feature-metrics` to set up PostHog success metrics.
- **Commit messages**: keep the full message under 300 characters.
- **PR evidence**: when opening or updating a PR that changes the UI, record screenshots and videos and post them on the PR. Follow [docs/agents/pr-evidence.md](docs/agents/pr-evidence.md). Never commit the media.
- **Branches & PRs**: managed via Graphite (`gt`); use the `graphite` skill.
  - **Branch name prefixes**: `feat/<…>` for features, `fix/<…>` for bugfixes, `chore/<…>` for everything else.
  - **Before `gt submit`** (do both, in this order):
    1. **Fix the branch name.** If the current branch doesn't use one of those prefixes (e.g. an auto-generated `claude/<slug>` worktree branch), rename it first: `git branch -m <name>` (works on untracked branches) or `gt rename <name>` (if already tracked). You **MUST** ask the user for the branch name whenever it is at all possible to ask — never auto-pick a name unless asking is genuinely impossible.
    2. **Track the branch.** Ensure it is tracked onto the branch directly below it in the stack: `gt track --parent <branch-below>`. The parent is the branch immediately beneath it, or the trunk if it sits at the bottom of the stack (note: the trunk is not necessarily named `main`).

## Code comments

Comments state WHY, never WHAT.

- DELETE IF SELF-EXPLANATORY: If a reader who can read the code would not be confused without the comment, delete the entire block.
- ONE WHY PER COMMENT: State the single non-obvious reason the code exists or behaves this way. Do not also trace the code's internal branching or filtering logic in prose. That is still WHAT, even when framed as justification.
- NO PLAN REFERENCES: Do not mention plan phases, task names, or step numbers from a plan in a comment.
- OMIT OBVIOUS WHY: Within a comment, cut any reason that follows trivially from the type signature, the function name, or an already-established fact. This trims one reason, not the whole comment, unless no non-obvious reason remains.
- SHORT AND FLAT: One or two sentences, not a multi-paragraph doc comment. Use "IMPORTANT:" to flag a genuine gotcha instead of weaving it into prose.

Example:

WRONG (traces the mechanism): /** * Whether execution has reached this MRF step. Normally the previous step * ran, but it may sit inside an if-then V2 block that a FALSE condition * skipped, so absence of an execution step proves nothing on its own... */

RIGHT (states only the motivating problem): /** * Checks whether execution reached this sub-trigger. * * Handles MRF submissions arriving before earlier steps finish running. */

## Skills

Skills live under `.claude/skills/` at the repo root and inside individual packages (e.g. [packages/frontend/.claude/skills/](packages/frontend/.claude/skills/), [packages/backend/.claude/skills/](packages/backend/.claude/skills/)). Prefer repo-committed skills over locally/globally-installed ones.

There are two kinds of skills, distinguished by whether they are listed in the sibling `skills-lock.json` (root, `packages/frontend/`, `packages/backend/`):

- **Upstream skills** — listed in `skills-lock.json`, installed via `skills add <repo> --skill <name> --agent claude-code -y`. Do **not** edit their files (`SKILL.md`, etc.); upstream updates may be merged later and would clobber local changes. Per-repo overrides to their behavior go in the "Skill overrides" section below (or in the relevant `rules/*.md` for package-scoped ones).
- **Plumber-specific skills** — anything in `.claude/skills/` that is **not** in `skills-lock.json`. These are authored in-repo and are freely editable. Create one with `skills init <name>` from the directory whose `.claude/skills/` should host it (repo root for cross-cutting skills, package root for package-scoped ones).

In-repo skills: `setup-production-monitoring` — plan production monitoring for a feature (grills on failure modes, finds existing signals in the code, outputs a plan + Datadog monitor JSON in chat). `setup-feature-metrics`: set up a feature's rollout, success metrics, dashboard and alerts in PostHog after the author approves a plan. `write-dogfooding-doc`: write a Notion dogfooding doc from a set of changes, with personas and a scenario plan the developer approves. `share-pr-evidence`: post a PR's UI screenshots and videos on the PR, with a private page as the fallback. `write-app-agents`: draft one app's `AGENTS.md` from the code, then correct it with the developer.

In-repo skill `langfuse-prompts`: draft, test and push AI Builder prompt versions through the private `plumber-prompts` repo. See [tools/langfuse/PROMPTS.md](tools/langfuse/PROMPTS.md).

### Skill overrides

- **caveman**: default to `lite` mode (overrides the skill's own default of `full`).

# Ultracite Code Standards

This project uses **Ultracite**, a zero-config preset that enforces strict code quality standards through automated formatting and linting.

## Quick Reference

- **Format code**: `pnpm exec ultracite fix`
- **Check for issues**: `pnpm exec ultracite check`
- **Diagnose setup**: `pnpm exec ultracite doctor`

CI does not run Ultracite. Run `pnpm run lint:ultracite` locally to see its errors. The CI `pnpm run lint` uses `oxlint.blocking.json`.

Oxlint + Oxfmt (the underlying engine) provides robust linting and formatting. Most issues are automatically fixable.

---

## Core Principles

Write code that is **accessible, performant, type-safe, and maintainable**. Focus on clarity and explicit intent over brevity.

### Type Safety & Explicitness

- Use explicit types for function parameters and return values when they enhance clarity
- Prefer `unknown` over `any` when the type is genuinely unknown
- Use const assertions (`as const`) for immutable values and literal types
- Leverage TypeScript's type narrowing instead of type assertions
- Use meaningful variable names instead of magic numbers - extract constants with descriptive names

### Modern JavaScript/TypeScript

- Write functions as arrow functions assigned to `const`, and define them above where they're used
- Prefer `for...of` loops over `.forEach()` and indexed `for` loops
- Use optional chaining (`?.`) and nullish coalescing (`??`) for safer property access
- Prefer template literals over string concatenation
- Use destructuring for object and array assignments
- Use `const` by default, `let` only when reassignment is needed, never `var`

### Async & Promises

- Always `await` promises in async functions - don't forget to use the return value
- Use `async/await` syntax instead of promise chains for better readability
- Handle errors appropriately in async code with try-catch blocks
- Don't use async functions as Promise executors

### React & JSX

- Use function components over class components
- Call hooks at the top level only, never conditionally
- When a hook dependency rule fires, first check whether the effect is needed, and whether adding the dependency changes when it runs
- Use the `key` prop for elements in iterables (prefer unique IDs over array indices)
- Nest children between opening and closing tags instead of passing as props
- Don't define components inside other components
- In JSX, work out a multi-way condition in a variable or helper above the `return`, not in a chain of ternaries

### Accessibility

- Use semantic HTML first; add ARIA only when no native element fits
- Provide meaningful alt text for images
- Use proper heading hierarchy
- Add labels for form inputs
- Make anything clickable a `<button>` or a link, so it works from the keyboard; don't add key handlers to a `<div>`
- Use semantic elements (`<button>`, `<nav>`, etc.) instead of divs with roles

### Error Handling & Debugging

- Remove `console.log`, `debugger`, and `alert` statements from production code
- Throw `Error` objects with descriptive messages, not strings or other values
- Use `try-catch` blocks meaningfully - don't catch errors just to rethrow them
- Prefer early returns over nested conditionals for error cases

### Code Organization

- Keep functions focused and under reasonable cognitive complexity limits
- Extract complex conditions into well-named boolean variables
- Use early returns to reduce nesting, and put braces around every `if` body, including a one-line guard
- Use a single ternary for a choice between two values. For three or more outcomes, use early returns or a lookup; never nest ternaries
- Group related code together and separate concerns
- Avoid import cycles; move shared code into a module both sides import
- Don't leave TODO or FIXME comments in new code. For an existing one, do the task, delete it if it's done, or leave it; never reword it to get past the linter

### Security

- Add `rel="noopener noreferrer"` when using `target="_blank"` on links
- Avoid `dangerouslySetInnerHTML` unless absolutely necessary
- Don't use `eval()` or assign directly to `document.cookie`
- Validate and sanitize user input

### Performance

- Avoid spread syntax in accumulators within loops
- Use top-level regex literals instead of creating them in loops
- Avoid barrel files (index files that only re-export other modules) inside an app; a package's entry point is fine
- Use proper image components (e.g., Next.js `<Image>`) over `<img>` tags

### Framework-Specific Guidance

**Next.js:**

- Use Next.js `<Image>` component for images
- Use `next/head` or App Router metadata API for head elements
- Use Server Components for async data fetching instead of async Client Components

**React 19+:**

- Use ref as a prop instead of `React.forwardRef`

**Solid/Svelte/Vue/Qwik:**

- Use `class` and `for` attributes (not `className` or `htmlFor`)

---

## Testing

- Write assertions inside `it()` or `test()` blocks
- Avoid done callbacks in async tests - use async/await instead
- Don't use `.only` or `.skip` in committed code
- Keep test suites reasonably flat - avoid excessive `describe` nesting

## When Oxlint + Oxfmt Can't Help

Oxlint + Oxfmt will catch most mechanical issues automatically. Focus your attention on:

1. **Business logic correctness** - Oxlint + Oxfmt can't validate your algorithms
2. **Meaningful naming** - Use descriptive names for functions, variables, and types
3. **Architecture decisions** - Component structure, data flow, and API design
4. **Edge cases** - Handle boundary conditions and error states
5. **User experience** - Accessibility, performance, and usability considerations
6. **Documentation** - Add comments for complex logic, but prefer self-documenting code

---

Most formatting and common issues are automatically fixed by Oxlint + Oxfmt. Run `pnpm exec ultracite fix` before committing to ensure compliance.
