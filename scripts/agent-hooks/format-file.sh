#!/usr/bin/env bash
# After-edit hook shared by Claude Code, Codex and Cursor. Formats the edited
# files with oxfmt, because lint passes on unformatted code and CI's Format
# check does not.
#
# IMPORTANT: always exits 0. A file mid-edit may not parse yet, and a failed
# format must not block the agent.
set -u

root=$(git rev-parse --show-toplevel 2>/dev/null) || exit 0
cd "$root" || exit 0

# Claude sends tool_input.file_path, Cursor sends file_path, and Codex sends
# an apply_patch payload in tool_input.command.
paths=$(jq -r '
  (.tool_input.file_path?, .file_path? | strings),
  (.tool_input.command? | strings | split("\n")[]
    | capture("^\\*\\*\\* (?:Add File|Update File|Move to): (?<path>.+)$").path)
')

files=()
while IFS= read -r path; do
  [ -n "$path" ] || continue
  path=${path#"$root"/}
  [ -f "$path" ] && files+=("$path")
done <<<"$paths"

# IMPORTANT: oxfmt formats the whole working directory when given no paths.
[ ${#files[@]} -gt 0 ] || exit 0

# Hooks run outside the agent's shell, so the default Node may be too old.
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
[ -s "$NVM_DIR/nvm.sh" ] || NVM_DIR=/opt/nvm
# shellcheck disable=SC1091
[ -s "$NVM_DIR/nvm.sh" ] && . "$NVM_DIR/nvm.sh" >/dev/null 2>&1 && nvm use >/dev/null 2>&1

[ -x node_modules/.bin/oxfmt ] || exit 0
node_modules/.bin/oxfmt --write --no-error-on-unmatched-pattern "${files[@]}" >/dev/null 2>&1
exit 0
