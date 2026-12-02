#!/usr/bin/env bash
# Before-shell hook shared by Claude Code, Codex and Cursor. Denies commands
# that skip git hooks or read .env secrets. Agents otherwise reach for
# `--no-verify` when a hook fails.
#
# Pass --cursor for Cursor's JSON reply. Claude Code and Codex read exit 2.
#
# IMPORTANT: this is friction, not a security boundary. A determined agent can
# still bypass it, so CI stays the real gate.
set -u

deny() {
  if [ "${cursor:-}" = 1 ]; then
    jq -cn --arg reason "$1" '{permission: "deny", agent_message: $reason}' 2>/dev/null ||
      echo '{"permission":"deny","agent_message":"guard-shell.sh needs jq."}'
  else
    echo "$1" >&2
  fi
  exit 2
}

[ "${1:-}" = "--cursor" ] && cursor=1
command -v jq >/dev/null 2>&1 || deny "guard-shell.sh needs jq. Install jq, then retry."
input=$(cat)

# Cursor also imports the Claude hooks, so skip that copy and let the
# --cursor entry in .cursor/hooks.json answer once.
[ "${cursor:-}" != 1 ] && jq -e 'has("cursor_version")' <<<"$input" >/dev/null 2>&1 && exit 0

reason=$(jq -r '
  # Drops text that only describes a command: heredoc bodies and commit
  # messages. Then drops quote characters, since quoting does not change what
  # the shell runs.
  (.tool_input.command? // .command? // "" | tostring
    | gsub("<<-?\\s*[\"'\'']?(?<t>\\w+)[\"'\'']?\\n(.|\\n)*?\\n\\s*\\k<t>"; "")
    | gsub("(?<flag>\\s-[a-zA-Z]*m|\\s--message)(=|\\s*)(\"(\\\\.|[^\"\\\\])*\"|'\''[^'\'']*'\''|\\S+)"; "\(.flag) ")
    | gsub("[\"'\'']"; "")) as $cmd
  | [$cmd | splits("&&|\\|\\||[;|\\n]")] as $segments
  | if ($segments | any(
          test("\\bgit\\b") and (
            # Git accepts any unambiguous prefix, such as --no-verif.
            test("--no-ver")
            # Only `pnpm run setup:git` may point hooks somewhere, at .githooks.
            or (test("core\\.hookspath"; "i")
                and (test("core\\.hookspath\\s+\\.githooks\\b"; "i") or test("--get\\b")) == false)
            or (test("\\bgit\\s+((-[Cc]\\s+\\S+|--?[a-z-]+(=\\S+)?)\\s+)*commit(\\s|$)")
                and test("(^|\\s)-[a-zA-Z]*n[a-zA-Z]*(\\s|$)"))
          )))
    then "Do not skip git hooks. Fix the failure the hook reports, then commit again."
    elif ($cmd | test("(^|[\\s/=<{,])\\.env(\\.[A-Za-z0-9_.-]+)?($|[\\s*/;|&),}])"))
    then "Do not read .env files. They hold real secrets. Use the .env-example files instead."
    else empty
    end
' <<<"$input") || deny "guard-shell.sh could not parse the hook input."

[ -n "$reason" ] && deny "$reason"
[ "${cursor:-}" = 1 ] && echo '{"permission":"allow"}'
exit 0
