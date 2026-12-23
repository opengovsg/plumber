# Ship hotfixes from the production release, not from develop-v2

Releases are tags on `develop-v2`. A release cut from the `develop-v2` tip ships every change merged since the last release. The v1.117.0 hotfix was cut that way. It carried 6 unrelated PRs, including the `execution_steps (created_at)` index behind the 2026-12-07 SEV-1.

A hotfix now ships from `hotfix/vX.Y.Z`, cut from the release production runs. Only the fixes go on it.

1. Merge the fix into `develop-v2` through a normal PR.
2. Run `hotfix-release.yml` with the PR numbers. It cherry-picks each squash commit with `-x` onto production.
3. The workflow deletes pending normal drafts and drafts `vX.Y.Z (hotfix)`. It deploys staging unless `skip-staging` is set.
4. A person publishes the draft. That deploys to production.

`deploy-production.yml` runs `verify-release.sh` before every deploy. It fails when a release drops a change production runs. It matches commits by patch and by the `-x` trailer.

The `publish-release` skill dispatches the workflow. It builds the branch by hand when a fix conflicts with production.

## Why

- Fixing on `develop-v2` first keeps it a superset of production. Nothing merges back.
- "Production" is the last release whose ECS deploy step succeeded, not the latest published release. A published release can fail verification and never deploy. A run can also fail after its ECS deploy step submitted the rollout.
- Production deploys share one concurrency group. Two releases deploying at once could each pass the guard and then overwrite each other.
- A patch version marks a hotfix, so normal releases bump only minor or major. A dev drafting a hotfix by hand needs no special title. Every past patch release was already an urgent release.
- To remove a change production runs, revert it in `develop-v2` and hotfix the revert. The guard blocks a branch that leaves the commit out, because it cannot tell that apart from a stale draft.
- A pending normal draft predates the fix. Publishing it would undo the hotfix. The workflow deletes it, so nobody handles drafts mid-incident. The next scheduled run drafts again from `develop-v2`.
- The workflow runs from the Actions tab with no local setup, and logs every run. A workflow cannot resolve a conflict, so the skill covers that case.
- The hotfix and scheduled release workflows share one concurrency group. Both create drafts and move `staging-v2`.

## Considered Options

- **Skill only.** Rejected: on-call would need Claude Code and a local checkout during an incident.
- **Leave pending drafts for the guard to block.** Rejected: the deploy would fail days later for whoever publishes the draft. Scheduled drafts would stall until someone deleted it.
- **Re-draft the normal release after a hotfix ships.** Rejected: the next scheduled run already does this.
- **Deploy every release through a `workflow_dispatch` on `develop-v2`.** Rejected for now. A release runs the workflow stored at its tag, so tags cut before the guard skip it. Closing that gap needs this change plus an IAM trust policy limited to `develop-v2`. The gap ends once a release containing the guard deploys.

## Rollout

1. Merge the release guard. Delete any draft that is pending at merge time, because it runs the old workflow.
2. Merge the hotfix workflow after a release containing the guard deploys. Every hotfix branch then carries the guard and a dispatchable `test-and-build.yml`.
3. Add a ruleset for `refs/heads/hotfix/*` that blocks deletion and force pushes.
