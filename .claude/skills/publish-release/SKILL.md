---
name: publish-release
description: >
  Publish a Plumber production release. Prompts the user to choose the version bump (minor / major) from the latest published release on origin, tags the `develop-v2` tip `vX.Y.Z`, pushes the tag to origin, then opens a draft GitHub release whose notes summarise the changes since the previous release. Use when the user asks to cut or publish a release, bump the version and release, tag a release, or ship develop-v2 to production. Also use it to hotfix production: ship only specific merged fixes without the rest of develop-v2.
---

# Publish a release

Ship Plumber to production by publishing a GitHub release from a version tag.

**Release model (fixed for this repo):**

- Releases ship from `develop-v2` (the trunk). There is no release PR. Nothing merges into `production`.
- The latest published release tag on origin is the version source of truth. The next version is that tag plus the chosen bump.
- `package.json` versions are not bumped. There is no release commit. The deploy resolves the version from the tag with `git describe` and passes it to the backend and frontend as `APP_VERSION`.
- The `develop-v2` tip is tagged `vX.Y.Z`. Only the tag is pushed to origin.
- The GitHub release is created from that tag as a **draft**. The human publishes it.
- Publishing fires `release: [released]`, which runs [.github/workflows/deploy-production.yml](../../../.github/workflows/deploy-production.yml). **Publishing is the production deploy.**

## Hard rules (non-negotiable)

1. **Never publish the release.** You create the draft. The human clicks Publish, because that deploys to production. Never run `gh release create` without `--draft`. Never run `gh release edit --draft=false`.
2. **Push only the `vX.Y.Z` tag.** Never push a branch, except a `hotfix/vX.Y.Z` branch in hotfix mode. Never force-push.
3. **Never edit `package.json` for a release.** Never create a release commit. The tag alone sets the version.
4. **Never tag before step 1 passes.** A release must be cut from a clean, fully-synced `develop-v2`.

## Procedure

Run each fenced block as a single command. Shell variables do not persist between tool calls.

### 1. Preconditions

```bash
git fetch origin develop-v2 --tags --quiet
git branch --show-current          # must be: develop-v2
git status --porcelain             # must be empty (clean tree)
git rev-parse HEAD                 # must equal...
git rev-parse origin/develop-v2    # ...this (local fully synced with origin)
gh release list --limit 100 --json tagName,isDraft --jq '.[] | select(.isDraft) | .tagName'
```

Abort and tell the user if: not on `develop-v2`, the tree is dirty, or local and `origin/develop-v2` diverge.

The last command lists draft releases. `scheduled-release.yml` creates drafts on its own. If one exists, tell the user and ask whether to publish that draft instead of cutting a new release.

### 2. Summarise the changes since the previous release

The previous release is the latest published release on origin. Drafts and pre-releases do not count:

```bash
PREV=$(gh api "repos/{owner}/{repo}/releases/latest" --jq .tag_name) && echo "since $PREV at $(git rev-parse HEAD)" && git log --oneline --no-merges "$PREV"..HEAD
```

Note the printed tag and SHA. Step 4 checks that neither changed.

This is the set of changes the release ships. Condense each commit into one release-note bullet. Keep the conventional-commit type prefix and the `(#PR)` number, e.g. `- chore: enable Datadog continuous profiling (#1805)`. **Exclude** old version-bump commits (messages matching `vX.Y.Z`).

If the list is empty or surprisingly small, surface that to the user before continuing. It may mean other branches still need to merge into `develop-v2`.

### 3. Prompt for the bump type

Take the step-2 tag `vX.Y.Z` and compute what each bump resolves to. Then use the **AskUserQuestion** tool to ask which bump to apply, with two options. Show the resulting version in each:

- **minor** (`X.(Y+1).0`) for new features, fixes and chores, backwards-compatible.
- **major** (`(X+1).0.0`) for breaking changes.

Never offer a patch bump. A patch version marks a hotfix, and only Hotfix mode creates one. If the user asks for a patch release, use Hotfix mode.

Recommend a default by scanning the step-2 commits. Any breaking change recommends major. Otherwise minor. Put the recommended option first and append " (Recommended)" to its label.

### 4. Tag

Replace `<bump>` with the chosen `minor` or `major`. Replace `<prev>` and `<sha>` with the tag and SHA that step 2 printed:

```bash
git fetch origin develop-v2 --tags --quiet
PREV=$(gh api "repos/{owner}/{repo}/releases/latest" --jq .tag_name)
SHA=$(git rev-parse origin/develop-v2)
if [ "$PREV" != "<prev>" ] || [ "$SHA" != "<sha>" ] || [ "$(git rev-parse HEAD)" != "$SHA" ]; then
  echo "release inputs changed: latest release $PREV, develop-v2 $SHA. Restart from step 1."
  exit 1
fi
[[ "$PREV" =~ ^v([0-9]+)\.([0-9]+)\.([0-9]+)$ ]] || { echo "latest release tag '$PREV' is not vX.Y.Z"; exit 1; }
MAJOR=${BASH_REMATCH[1]} MINOR=${BASH_REMATCH[2]}
case <bump> in
  major) NEW="v$((MAJOR + 1)).0.0" ;;
  minor) NEW="v$MAJOR.$((MINOR + 1)).0" ;;
esac
git rev-parse -q --verify "refs/tags/$NEW" && { echo "$NEW already exists locally"; exit 1; }
git ls-remote --exit-code --tags origin "refs/tags/$NEW" > /dev/null && { echo "$NEW already exists on origin"; exit 1; }
git tag "$NEW" "$SHA" && echo "tagged $NEW at $SHA"
```

Another release can ship while the user answers the bump prompt. Tagging the older `HEAD` under a higher version would roll production back. If the script reports changed inputs, restart from step 1 so the notes and bump match the new state.

The script aborts if the new tag already exists. `scheduled-release.yml` reserves its tag when it drafts a release, so an existing tag usually means a draft is waiting.

### 5. Verify

```bash
git tag --points-at HEAD                  # expect: vX.Y.Z
git describe --tags --match 'v[0-9]*.[0-9]*.[0-9]*'   # expect: vX.Y.Z
git status --porcelain                    # expect: empty
```

`git describe` must print exactly `vX.Y.Z`. The deploy runs the same command to set the version the app reports.

If anything is off (wrong version, stray tag), delete the tag and retry:

```bash
git tag -d vX.Y.Z
```

### 6. Push the tag

```bash
git push origin vX.Y.Z
```

Pushing the tag does not deploy. Only publishing the release does.

### 7. Create the draft release

Confirm the tag reached origin, and that no release already exists for it:

```bash
git ls-remote --tags origin "vX.Y.Z" | grep -q . && echo "tag on origin" || echo "TAG NOT on origin"
gh release view "vX.Y.Z" --json isDraft,url 2>/dev/null || echo "no existing release"
```

If the tag is missing from origin, stop. `gh release create` would otherwise create its own tag from the default branch.

Write the step-2 bullets to a notes file with the **Write** tool, then:

```bash
gh release create "vX.Y.Z" --draft --title "vX.Y.Z" --notes-file <path-to-notes>
```

### 8. Hand the publish to the user

Report the draft release URL. State plainly that clicking Publish deploys `vX.Y.Z` to production, and that no deploy runs until they do.

## Hotfix mode

Use this when the user wants to ship one or more fixes to production without the rest of `develop-v2`. Never cut a hotfix from the `develop-v2` tip. That ships every change merged since the last release.

[.github/workflows/hotfix-release.yml](../../../.github/workflows/hotfix-release.yml) does the work. It cuts `hotfix/vX.Y.Z` from the release production runs, cherry-picks the fixes, deletes pending normal drafts, drafts `vX.Y.Z (hotfix)` and deploys staging. A patch version marks a hotfix: the workflow treats any draft with a patch number above 0 as one, whatever its title. Rationale: [docs/adr/0002-separate-hotfix-path.md](../../../docs/adr/0002-separate-hotfix-path.md).

### H1. Check the fixes are merged

Each fix must already be squash-merged into `develop-v2`. That keeps `develop-v2` a superset of production. If a fix is still an open PR, stop and ask the user to merge it first.

### H2. Run the workflow

Set `skip-staging=true` only when the user says the incident cannot wait for staging:

```bash
gh workflow run hotfix-release.yml --ref develop-v2 -f prs="<PR numbers, separated by spaces>" -f skip-staging=false
```

`gh` prints the URL of the run it created. Take the run ID from the end of that URL and follow that run only. If no URL is printed, list your own recent dispatches. Pick the run only if exactly one started after your dispatch. Otherwise stop and ask the user which run is theirs. Another run can belong to someone else's incident.

```bash
gh run list --workflow hotfix-release.yml --event workflow_dispatch --user "$(gh api user --jq .login)" --limit 5 --json databaseId,createdAt,status,url
gh run watch <run-id> --exit-status
```

When the run succeeds, read the hotfix tag from its summary. Resolve the commit the tag points to:

```bash
git fetch origin --tags --quiet && git rev-parse "vX.Y.Z^{commit}"
```

Unless staging was skipped, wait for the staging deploy of that exact commit. Do not hand off while it is pending or failed:

```bash
gh run list --workflow deploy-staging.yml --branch staging-v2 --limit 5 --json databaseId,headSha,status,conclusion
gh run watch <databaseId of the run whose headSha is the hotfix commit> --exit-status
```

That run only submits the deployment, because `deploy.yml` does not wait for the service to stabilize. CodeDeploy rolls it out afterwards. Poll staging until it reports the hotfix version, `X.Y.Z` without the `v`. The tag exists before staging builds, so the version matches it exactly:

```bash
curl -s https://staging.plumber.gov.sg/graphql -H 'content-type: application/json' -d '{"query":"{ healthcheck { version } }"}'
```

Old tasks keep serving until the rollout finishes. Wait until three polls a minute apart return the hotfix version. If staging still reports the old version after 20 minutes, or the request fails, stop. Ask the user to check the CodeDeploy deployment in AWS. Hand off only once the user confirms it succeeded.

Then report the draft URL. State plainly that publishing it deploys to production. Tell the user to check CI on the hotfix branch first. If staging was skipped, say so again.

### H3. When a fix does not apply cleanly

The workflow stops with "does not apply cleanly" when a fix conflicts with production. Build the branch by hand, then run the workflow again. A rerun reuses a branch that holds exactly the same fixes.

Find production and the hotfix version:

```bash
GH_REPO=opengovsg/plumber bash .github/scripts/production-release.sh
```

The hotfix tag is that tag plus a patch bump. Cherry-pick each fix's squash commit in merge order. Keep `-x`: the release guard and the rerun match picks by its trailer.

```bash
git fetch origin develop-v2 --tags --quiet
git switch -c hotfix/vX.Y.Z <production-sha>
git cherry-pick -x <squash-commit-sha>
```

Resolve each conflict with the user. Change only what the conflict needs. `git cherry-pick --continue` keeps the trailer. Then check the branch against production and against `develop-v2`:

```bash
bash .github/scripts/verify-release.sh <production-sha> HEAD
bash .github/scripts/verify-release.sh HEAD origin/develop-v2
git diff --stat <production-sha>..HEAD
```

Both checks must pass. Show the user the diff summary and get their go-ahead. Record the approved commit with `git rev-parse HEAD`. Then push the branch and rerun H2 with the same PR numbers:

```bash
git push origin hotfix/vX.Y.Z
```

In H2, the tag must resolve to the approved commit, under the same `vX.Y.Z`. If production moved during the rerun, the workflow cuts a different branch. Then stop, tell the user, and start H3 again from the new production release.

If the workflow says a PR was not squash-merged, stop and tell the user. `develop-v2` only allows squash merges, so a non-squash fix means its ruleset changed.

### H4. Remove a change production runs

Revert the change. Never build a branch that leaves the change's commit out. The release guard blocks that, because it cannot tell a deliberate drop from a stale draft.

1. Open a PR against `develop-v2` that reverts the change. Use GitHub's **Revert** button on the merged PR, or `git revert <squash-commit-sha>`.
2. Squash-merge the revert PR.
3. Run H2 with the revert PR's number.

The revert lands in `develop-v2` too, so the next normal release does not bring the change back.

## Escape hatch: releasing without deploying

`deploy-production.yml` listens for `released`, not `published`. A release marked pre-release (`--prerelease`) publishes without deploying. Un-checking "pre-release" later fires `released` and deploys then.

A pre-release does not count as the latest published release. The next release computes its version from the last full release, so it can reuse the pre-release's version. Promote or delete the pre-release before cutting another.

## Gotcha: do not read the version from `package.json`

`package.json` versions are no longer bumped and lag behind the tags. Any version computed from them can collide with an existing release.

## Gotcha: workflow-created releases do not deploy

A release created by a workflow using the default `GITHUB_TOKEN` fires no `release` event. Create releases with your own `gh` credentials or a GitHub App token.
