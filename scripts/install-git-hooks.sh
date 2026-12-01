#!/bin/sh
# Installs the repo's git hooks from a trusted ref into the git directory.
# IMPORTANT: hooks must not come from the working tree. Git would then run
# whatever hooks the checked-out branch contains, including a fork PR's.
# Re-run this after hooks change on the trusted ref.
set -eu

ref="${PLUMBER_HOOKS_REF:-origin/develop-v2}"
if [ "$ref" = "origin/develop-v2" ]; then
  git fetch --quiet origin develop-v2 ||
    echo "install-git-hooks: could not fetch origin/develop-v2. Using the local copy." >&2
fi
commit=$(git rev-parse --verify --quiet "$ref^{commit}") || {
  echo "install-git-hooks: $ref not found. Fetch it, or set PLUMBER_HOOKS_REF." >&2
  exit 1
}

common_dir=$(git rev-parse --path-format=absolute --git-common-dir)
dest="$common_dir/plumber-hooks"
staging=$(mktemp -d "$common_dir/plumber-hooks.XXXXXX")
trap 'rm -rf "$staging"' EXIT

git ls-tree --name-only "$commit" .githooks/ | while IFS= read -r path; do
  name=$(basename "$path")
  git show "$commit:$path" >"$staging/$name"
  chmod +x "$staging/$name"
done

rm -rf "$dest"
mv "$staging" "$dest"
trap - EXIT
git config --local core.hooksPath "$dest"
echo "Installed git hooks from $ref ($(git rev-parse --short "$commit")) into $dest"
