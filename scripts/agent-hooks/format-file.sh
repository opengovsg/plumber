#!/usr/bin/env bash
# After-edit hook shared by Claude Code, Codex and Cursor. Formats the edited
# files with oxfmt, because lint passes on unformatted code and CI's Format
# check does not.
#
# IMPORTANT: always exits 0. A file mid-edit may not parse yet, and a failed
# format must not block the agent.
set -u

input=$(cat)
root=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0

# Cursor also imports the Claude hooks, so skip that copy and let the
# --cursor entry in .cursor/hooks.json do the work once.
[ "${1:-}" != "--cursor" ] && jq -e 'has("cursor_version")' <<<"$input" >/dev/null 2>&1 && exit 0

# A fresh worktree has no node_modules until `pnpm install`, so fall back to
# the main checkout's copy.
oxfmt="$root/node_modules/.bin/oxfmt"
if [ ! -x "$oxfmt" ]; then
  common=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)
  oxfmt="$(dirname "$common")/node_modules/.bin/oxfmt"
fi
[ -x "$oxfmt" ] || exit 0

# Codex sends patch paths relative to the session cwd, not the repo root.
cwd=$(jq -r '.cwd? // empty' <<<"$input" 2>/dev/null)
# Claude sends tool_input.file_path, Cursor sends file_path, and Codex sends
# an apply_patch payload in tool_input.command.
paths=$(jq -r '
  (.tool_input.file_path?, .file_path? | strings),
  (.tool_input.command? | strings | split("\n")[] | rtrimstr("\r")
    | capture("^\\*\\*\\* (?:Add File|Update File|Move to): (?<path>.+)$").path)
' <<<"$input" 2>/dev/null)

files=()
while IFS= read -r path; do
  [ -n "$path" ] || continue
  case "$path" in
    /*) ;;
    *) path="${cwd:-$root}/$path" ;;
  esac
  # CI's Format check only covers packages/, so formatting other files adds
  # unrelated diff noise.
  case "$path" in
    "$root"/packages/*) [ -f "$path" ] && files+=("${path#"$root"/}") ;;
  esac
done <<<"$paths"

# IMPORTANT: oxfmt formats the whole working directory when given no paths.
[ ${#files[@]} -gt 0 ] || exit 0

cd "$root" || exit 0

# Hooks run outside the agent's shell, so the default Node may be too old.
wanted=$(cat .nvmrc 2>/dev/null)
if [ "$(node -v 2>/dev/null)" != "v${wanted#v}" ]; then
  export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
  [ -s "$NVM_DIR/nvm.sh" ] || NVM_DIR=/opt/nvm
  # shellcheck disable=SC1091
  [ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" >/dev/null 2>&1 && nvm use >/dev/null 2>&1
fi

"$oxfmt" --write --no-error-on-unmatched-pattern -- "${files[@]}" >/dev/null 2>&1
exit 0
