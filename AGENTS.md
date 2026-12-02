# Introduction

Plumber is a no-code workflow automation tool. Users build "flows" out of triggers and actions provided by integrated "apps" (FormSG, Postman, M365 Excel, Slack, etc.). Flow executions are queued and run by background workers (some flow triggers run on the server).

This uses a pnpm workspaces monorepo:

- [packages/backend/](packages/backend/) — server + workers. Scoped rules: [.claude/rules/backend.md](.claude/rules/backend.md).
- [packages/frontend/](packages/frontend/) — React app. Scoped rules: [.claude/rules/frontend.md](.claude/rules/frontend.md).
- [packages/types/](packages/types/) — shared `@plumber/types` (linked via `workspace:*` deps).
- [packages/shared/](packages/shared/): shared runtime code (`@plumber/shared`).
- [packages/backend-models/](packages/backend-models/): column-only backend models for packages outside the backend.
- [packages/backend-archive/](packages/backend-archive/): ECS task that archives old executions to S3, plus a rehydrate CLI.
- [packages/backend-analytics/](packages/backend-analytics/): analytics export library that `backend-archive` runs each night.
- [packages/e2e/](packages/e2e/): Playwright end-to-end tests.

## Language and phrasing

These rules apply to all output, including code comments and commit
messages. Follow them to maintain maximum clarity and eliminate filler:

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

**Node version:** run `nvm use` (repo `.nvmrc`) before any `pnpm`, `npm`, `npx`, or `node`
command. Claude Code does this automatically via a hook. Other agents must do it
explicitly, e.g. `nvm use && pnpm --filter backend run lint`.

**Human dev loop** (for context, so you understand what state the human's environment is in):

- `pnpm run setup` — one-time per session; brings up Postgres, Redis, DynamoDB, MinIO, etc. via Docker.
- `pnpm run dev` — runs backend + frontend + worker. The human re-runs / restarts this on backend changes; the frontend hot-reloads on its own.
- `pnpm run teardown` — tears the Docker services back down when the human is done.

**Secrets:** there is no `packages/backend/.env`. Never create or read one. Never run
`pnpm run dev` or `pnpm run setup` either. Both fetch secrets from 1Password behind a
biometric prompt that an agent cannot answer.

- `pnpm run dev:sample-env` — run this instead. It boots backend, worker and frontend on
  `.env-example` placeholders. Each linked worktree gets its own ports. The backend's LaunchDarkly client runs offline.
- **`dev:sample-env` cannot reach real FormSG, M365, Postman, Databricks, sgID or SSO.**
  Those calls fail with third-party authentication errors. That is expected, not a bug to
  fix.
- `lint`, `typecheck` and `migrate` need nothing. They already read `.env-example`.
- **`test:unit` needs Docker running** (`pnpm run setup`), even though it reads
  `.env-example` and touches no schema. Backend unit tests create real Redis clients at
  import time. Without Redis reachable, they retry the connection forever instead of
  failing fast, and the run hangs with no test output.

**Testing:**

- `pnpm test` — runs frontend tests, backend unit tests, and backend integration tests as separate Turborepo tasks (`turbo run test test:unit test:integration`).
- `pnpm --filter backend run test:unit` — runs backend unit tests only. Requires Docker (see above).
- `pnpm exec vitest path/to/file.test.ts` — single unit test file; use `-t "<pattern>"` to filter by name.
- Backend integration tests use the `.itest.ts` suffix and require Docker/testcontainers — see [.claude/rules/backend.md](.claude/rules/backend.md).

## Conventions

- **Backend test file naming**: `*.test.ts` = unit (no DB), `*.itest.ts` = integration (real Postgres/Redis/DynamoDB via testcontainers, parallel with per-worker isolation). Don't mix.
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
- **Agent hooks**: [scripts/agent-hooks/](scripts/agent-hooks/) formats edited files under `packages/` and blocks `--no-verify` and `.env` reads. Claude Code, Codex and Cursor all run them. They need `jq`.
  - Codex skips the hooks until you approve them in `/hooks`. It reads `.codex/hooks.json` from the main checkout, not from a linked worktree.
  - Cursor CLI runs project hooks only in a trusted workspace (`cursor-agent --trust`).
  - IMPORTANT: these hooks add friction. They are not a gate, because an agent can run without them. CI's required checks are the gate.
- **Branches & PRs**: stack PRs with [gh-stack](https://github.com/github/gh-stack) (`gh stack`) and its `gh-stack` skill. Install it with `gh extension install github/gh-stack`. Use Graphite (`gt`) and the `graphite` skill only if the user says they prefer it.
  - **Branch name prefixes**: `feat/<…>` for features, `fix/<…>` for bugfixes, `chore/<…>` for everything else.
  - **Before submitting** (do both, in this order):
    1. **Fix the branch name.** Rename a branch that lacks one of those prefixes, such as an auto-generated `claude/<slug>` worktree branch. Use `git branch -m <name>`, or `gt rename <name>` for a branch Graphite already tracks. You **MUST** ask the user for the branch name. Pick one yourself only when you cannot ask.
    2. **Stack the branch** on the branch directly below it, or on the trunk `develop-v2` at the bottom of the stack. With gh-stack, run `gh stack init --base develop-v2 <branch>` for a new stack, or `gh stack add <branch>` from the branch below. With Graphite, run `gt track --parent <branch-below>`.
  - **Submit** with `gh stack submit --auto`, or `gt submit` with Graphite.

## Code comments

Comments state WHY, never WHAT.

- DELETE IF SELF-EXPLANATORY: If a reader who can read the code would not be confused without the comment, delete the entire block.
- ONE WHY PER COMMENT: State the single non-obvious reason the code exists or behaves this way. Do not also trace the code's internal branching or filtering logic in prose. That is still WHAT, even when framed as justification.
- NO PLAN REFERENCES: Do not mention plan phases, task names, or step numbers from a plan in a comment.
- OMIT OBVIOUS WHY: Within a comment, cut any reason that follows trivially from the type signature, the function name, or an already-established fact. This trims one reason, not the whole comment, unless no non-obvious reason remains.
- SHORT AND FLAT: One or two sentences, not a multi-paragraph doc comment. Use "IMPORTANT:" to flag a genuine gotcha instead of weaving it into prose.

Example:

WRONG (traces the mechanism):
/** * Whether execution has reached this MRF step. Normally the previous step * ran, but it may sit inside an if-then V2 block that a FALSE condition * skipped, so absence of an execution step proves nothing on its own...
*/

RIGHT (states only the motivating problem):
/** * Checks whether execution reached this sub-trigger. * * Handles MRF submissions arriving before earlier steps finish running.
*/

## Skills

Skills live under `.claude/skills/` at the repo root and inside individual packages ([packages/frontend/.claude/skills/](packages/frontend/.claude/skills/), [packages/e2e/.claude/skills/](packages/e2e/.claude/skills/)). Prefer repo-committed skills over locally/globally-installed ones.

There are two kinds of skills, distinguished by whether they are listed in the sibling `skills-lock.json` (root, `packages/frontend/`):

- **Upstream skills** — listed in `skills-lock.json`, installed via `skills add <repo> --skill <name> --agent claude-code -y`. Do **not** edit their files (`SKILL.md`, etc.); upstream updates may be merged later and would clobber local changes. Per-repo overrides to their behavior go in the "Skill overrides" section below (or in the relevant `rules/*.md` for package-scoped ones).
- **Plumber-specific skills** — anything in `.claude/skills/` that is **not** in `skills-lock.json`. These are authored in-repo and are freely editable. Create one with `skills init <name>` from the directory whose `.claude/skills/` should host it (repo root for cross-cutting skills, package root for package-scoped ones).

In-repo skills: `setup-production-monitoring` — plan production monitoring for a feature (grills on failure modes, finds existing signals in the code, outputs a plan + Datadog monitor JSON in chat). `setup-feature-metrics`: set up a feature's rollout, success metrics, dashboard and alerts in PostHog after the author approves a plan. `write-dogfooding-doc`: write a Notion dogfooding doc from a set of changes, with personas and a scenario plan the developer approves.

In-repo skill `langfuse-prompts`: draft, test and push AI Builder prompt versions through the private `plumber-prompts` repo. See [tools/langfuse/PROMPTS.md](tools/langfuse/PROMPTS.md).

More in-repo skills:

- `adversarial-review`: read-only review that challenges the design, assumptions and failure modes of local changes.
- `bump-dependency`: research and apply a pnpm dependency bump across the monorepo.
- `get-metrics-sql`: turn a business-metrics question about pipes, executions or users into Postgres SQL.
- `publish-release`: tag `develop-v2` and draft a production release.
- `create-e2e-test` (in `packages/e2e`): add a Playwright E2E spec or the fixture it needs.

### Skill overrides

- **caveman**: default to `lite` mode (overrides the skill's own default of `full`).
