#!/usr/bin/env bash
# Before-shell hook shared by Claude Code, Codex and Cursor. Denies commands
# that skip git hooks or read .env secrets. Agents otherwise reach for
# `--no-verify` when a hook fails.
#
# Pass --cursor for Cursor's JSON reply. Claude Code and Codex read exit 2.
set -u

reason=$(jq -r '
  # Drops quoted text so commit messages that mention these flags pass.
  (.tool_input.command? // .command? // ""
    | gsub("\"[^\"]*\"|'\''[^'\'']*'\''"; "")) as $cmd
  | [$cmd | splits("&&|\\|\\||[;|\\n]")] as $segments
  | if ($segments | any(
          test("\\bgit\\b") and (
            test("--no-verify\\b")
            or test("-c\\s*core\\.hooksPath")
            or (test("\\bcommit\\b") and test("(^|\\s)-[a-zA-Z]*n[a-zA-Z]*(\\s|$)"))
          )))
    then "Do not skip git hooks. Fix the failure the hook reports, then commit again."
    elif ($cmd | test("(^|[\\s/\"'\''=<])\\.env(\\.[A-Za-z0-9_.-]+)?($|[\\s\"'\''*/;|&)])"))
    then "Do not read .env files. They hold real secrets. Use the .env-example files instead."
    else empty
    end
')

if [ "${1:-}" = "--cursor" ]; then
  if [ -n "$reason" ]; then
    jq -cn --arg reason "$reason" '{permission: "deny", agent_message: $reason}'
  else
    echo '{"permission":"allow"}'
  fi
  exit 0
fi

if [ -n "$reason" ]; then
  echo "$reason" >&2
  exit 2
fi
