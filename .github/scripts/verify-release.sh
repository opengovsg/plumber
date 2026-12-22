#!/usr/bin/env bash
# Usage: verify-release.sh <previous-release> <new-release>
#
# Fails when the new release drops a change that the previous release shipped.
# A hotfix branch is cut from the last release tag, not from develop-v2. So a
# release drafted before the fix merged would undo the hotfix in production.
set -euo pipefail

if [ "$#" -ne 2 ]; then
  echo "Usage: $0 <previous-release> <new-release>" >&2
  exit 2
fi

previous_sha="$(git rev-parse --verify "$1^{commit}")"
new_sha="$(git rev-parse --verify "$2^{commit}")"

# git cherry skips merge commits, so it cannot see an edit made while resolving a merge.
shipped_merges="$(git rev-list --merges "${new_sha}..${previous_sha}")"
if [ -n "${shipped_merges}" ]; then
  echo "$1 has merge commits that $2 lacks. Compare them by hand:"
  git log --format='  %h %s' --merges "${new_sha}..${previous_sha}"
  exit 1
fi

missing=()
# "+" marks a commit in the previous release with no same-patch commit in the new one.
while read -r mark sha; do
  if [ "${mark}" != "+" ]; then
    continue
  fi
  # Resolving a cherry-pick conflict changes the patch. The -x trailer still names the source commit.
  source_sha="$(git log -1 --format=%B "${sha}" |
    sed -nE 's/^\(cherry picked from commit ([0-9a-f]{40})\)$/\1/p' |
    tail -n 1)"
  if [ -n "${source_sha}" ] && git merge-base --is-ancestor "${source_sha}" "${new_sha}" 2> /dev/null; then
    continue
  fi
  missing+=("${sha}")
done < <(git cherry "${new_sha}" "${previous_sha}")

if [ "${#missing[@]}" -eq 0 ]; then
  echo "$2 keeps every change in $1."
  exit 0
fi

echo "$2 drops ${#missing[@]} change(s) that $1 shipped:"
for sha in "${missing[@]}"; do
  git log -1 --format='  %h %s' "${sha}"
done
exit 1
