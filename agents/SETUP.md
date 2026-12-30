# Agent setup

Steps for a coding agent to install, run and test Plumber in this checkout.
Run every command from the repo root.
Each step ends on a **check**. Start the next step only when the check passes.

## Human-only prerequisites

A person sets these up once per machine, using the team onboarding guide in Notion.
When a check fails because one is missing, stop and ask the user to fix it.

- **Docker runtime**: the team uses OrbStack. The user starts OrbStack after each reboot.
- **Private registry token**: the user exports `NPM_TASKFORCESH_TOKEN` from `~/.zshenv`. It authenticates `npm.taskforce.sh`, which serves `@taskforcesh/bullmq-pro`.
- **1Password environments and `op-dev.json`**: only `pnpm run setup`, `pnpm run dev` and `pnpm run test:e2e` read them. Each one waits on a biometric prompt that an agent cannot answer.
- **nvm**: installed in the user's shell.

Leave shell profiles, 1Password and OrbStack settings to the user.

## 1. Select the Node version

```bash
nvm use
```

Claude Code runs this automatically through a hook. Other agents prefix every `pnpm`, `node` or `npx` command with it.
If nvm reports the version as missing, run `nvm install`.

**Check**: `node -v` prints the version in `.nvmrc`.

## 2. Check pnpm

```bash
pnpm -v
```

**Check**: the output matches `packageManager` in `package.json`.
If pnpm is missing or on another version, ask the user to install the right one.

## 3. Authenticate the private registry

Confirm the token exists without printing it:

```bash
[ -n "$NPM_TASKFORCESH_TOKEN" ] && echo set || echo missing
```

Confirm pnpm reads the token from that variable:

```bash
pnpm config get '//npm.taskforce.sh/:_authToken' | grep -qF '${NPM_TASKFORCESH_TOKEN}' && echo ok || echo missing
```

If the second command prints `missing`, write the placeholder. It stores the variable name, not the token:

```bash
pnpm config set '//npm.taskforce.sh/:_authToken' '${NPM_TASKFORCESH_TOKEN}'
```

**Check**: both commands print `set` and `ok`.
If the token is `missing`, ask the user to export it.

## 4. Install dependencies

```bash
pnpm install
```

`postinstall` runs `pnpm run gqlc`, which generates the GraphQL types.
A `401` from `npm.taskforce.sh` means step 3 is incomplete.

**Check**: the command exits 0.

## 5. Install the git hooks

```bash
git config core.hooksPath
```

If the output already ends in `/plumber-hooks`, skip this step. Otherwise run:

```bash
pnpm run setup:git
```

**Check**: `git config core.hooksPath` ends in `/plumber-hooks`.

## 6. Check Docker

```bash
docker info > /dev/null && docker context inspect --format '{{.Endpoints.docker.Host}}'
```

**Check**: `docker info` succeeds, and the endpoint starts with `unix://`.
If Docker is down, ask the user to start OrbStack.
If the endpoint is a remote host, stop and ask the user. The dev scripts refuse remote daemons.

## 7. Run the app

Start this as a background process:

```bash
pnpm run dev:sample-env
```

It runs these in order:

1. Starts Postgres, tiles Postgres, Redis, MinIO and DynamoDB in Docker.
2. Migrates the local database.
3. Starts the backend, worker and frontend on `.env-example` placeholders, with LaunchDarkly offline.

Find the ports:

- **Main checkout**: backend on `3000`, frontend on `3001`.
- **Linked worktree**: backend on the number in `$(git rev-parse --git-dir)/plumber-port`. The frontend uses that number plus one.

```bash
curl -s -X POST -H 'Content-Type: application/json' \
  -d '{"query":"{ healthcheck { version nodeVersion } }"}' \
  http://localhost:<backend port>/graphql
```

**Check**: the response contains `nodeVersion`, and `http://localhost:<frontend port>` serves the app.

Expected failures, which are not bugs:

- Calls to FormSG, M365, Postman, Databricks, sgID and SSO fail with authentication errors.
- The Cloudflare tunnel does not start. It needs `CLOUDFLARE_TOKEN` from 1Password. Webhook and Slack testing need it, so ask the user for those.

When done, stop only the process you started.
Leave the Docker services running, since every worktree shares them.
Run `pnpm run teardown` only when the user asks.

## 8. Verify the toolchain

```bash
pnpm run lint
```

```bash
pnpm run typecheck
```

Run backend unit tests only while the Docker services are up. Step 7 starts them. To start them without the app, run `node scripts/ensure-dev-services.mjs`.

```bash
pnpm --filter backend run test:unit
```

Integration tests (`*.itest.ts`) need only Docker. Testcontainers starts their services.

**Check**: lint, typecheck and unit tests pass on an unmodified checkout.
Report any failure to the user before you change code.

## Local services reference

| Service        | Address                 | Login                               |
| -------------- | ----------------------- | ----------------------------------- |
| Postgres       | `localhost:5432`        | `.env-example` `POSTGRES_*`         |
| Tiles Postgres | `localhost:5431`        | `.env-example` `TILES_POSTGRES_*`   |
| Redis          | `localhost:6379`        | none                                |
| MinIO API      | `http://localhost:9000` | `minio-username` / `minio-password` |
| MinIO console  | `http://localhost:9001` | `minio-username` / `minio-password` |
| DynamoDB local | `http://localhost:8000` | `.env-example` dummy AWS keys       |

`dev:sample-env` passes only a fixed list of shell variables, such as `PATH` and `HOME`, to the app.
Exported variables like `ENABLE_BULLMQ_DASHBOARD` do not reach it.
The BullMQ dashboard at `/admin/queues` therefore stays off under `dev:sample-env`.
