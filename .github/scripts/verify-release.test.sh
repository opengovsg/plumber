#!/usr/bin/env bash
# Tests verify-release.sh against throwaway git repos.
set -euo pipefail

script="$(cd "$(dirname "$0")" && pwd)/verify-release.sh"
failures=0

new_repo() {
  repo="$(mktemp -d)"
  cd "${repo}"
  git init -q -b develop-v2
  git config user.email test@example.com
  git config user.name test
  git config commit.gpgsign false
  commit base
  git tag v1.0.0
}

commit() {
  echo "$1" > "$1.txt"
  git add "$1.txt"
  git commit -q -m "$1"
}

expect() {
  local expected="$1" name="$2" previous="$3" new="$4"
  local actual=pass
  if ! bash "${script}" "${previous}" "${new}" > /dev/null; then
    actual=fail
  fi
  if [ "${actual}" = "${expected}" ]; then
    echo "ok: ${name}"
  else
    echo "FAILED: ${name} (expected ${expected}, got ${actual})"
    failures=$((failures + 1))
  fi
}

# Hotfix v1.0.1 ships fix A on top of v1.0.0. develop-v2 holds B, then A.
hotfix_setup() {
  new_repo
  commit feature-b
  git tag stale-draft
  commit fix-a
  fix_sha="$(git rev-parse HEAD)"
  git checkout -q -b hotfix/v1.0.1 v1.0.0
  git cherry-pick -x "${fix_sha}" > /dev/null
  git tag v1.0.1
  git checkout -q develop-v2
}

new_repo
commit feature-b
git tag v1.1.0
expect pass "normal release after normal release" v1.0.0 v1.1.0
expect fail "release older than production" v1.1.0 v1.0.0

hotfix_setup
expect pass "hotfix after normal release" v1.0.0 v1.0.1
expect pass "normal release that contains the fix" v1.0.1 develop-v2
expect fail "draft cut before the fix merged" v1.0.1 stale-draft

# A resolved conflict changes the patch, so only the -x trailer matches it.
new_repo
commit feature-b
echo upstream > fix.txt
git add fix.txt
git commit -q -m fix-a
fix_sha="$(git rev-parse HEAD)"
git checkout -q -b hotfix/v1.0.1 v1.0.0
echo resolved > fix.txt
git add fix.txt
git commit -q -m "fix-a" -m "(cherry picked from commit ${fix_sha})"
git tag v1.0.1
expect pass "conflict-resolved cherry-pick" v1.0.1 develop-v2
expect fail "conflict-resolved cherry-pick, fix not merged" v1.0.1 v1.0.0

# An edit made while resolving a merge is invisible to git cherry.
new_repo
git checkout -q -b side
commit side
git checkout -q develop-v2
commit main
git merge -q --no-ff -m merge-shipped side
echo resolved > merge-fix.txt
git add merge-fix.txt
git commit -q --amend --no-edit
git tag v1.1.0
git checkout -q -b candidate HEAD^1
git merge -q --no-ff -m merge-candidate side
expect fail "shipped merge commit with its own edit" v1.1.0 candidate

if [ "${failures}" -ne 0 ]; then
  echo "${failures} test(s) failed"
  exit 1
fi
echo "All tests passed"
