#!/usr/bin/env bash
# Cursor cannot rewrite a command, so this hook denies it.
# Matching node -v is enough. Cloud shells prepend a cd.
input=$(cat)
command=$(printf '%s' "$input" | jq -r '.command // empty')
repo=$(CDPATH= cd "$(dirname "$0")/../.." && pwd -P)
cwd=$(printf '%s' "$input" | jq -r '.cwd // empty')
start=$repo
if [ -n "$cwd" ] && [ -d "$cwd" ]; then
  # Logical path, so a relative cd target with .. resolves the way Bash does.
  start=$(CDPATH= cd "$cwd" && pwd)
fi

allow() { printf '%s\n' '{"permission":"allow"}'; exit 0; }
deny() {
  printf '%s\n' '{"permission":"deny","agent_message":"Run nvm use && before npm, npx, pnpm, or node. A leading cd is fine. Do not change directory again after it."}'
  exit 0
}

# IMPORTANT: bash -c '...' runs a quoted tool, so the tool check reads the raw command.
# Quotes are stripped only for the cd and nvm checks, where they are literal.
shown=$(printf '%s' "$command" | sed "s/'[^']*'//g")
if ! printf '%s' "$command" | grep -Eq '(^|[^[:alnum:]_.])(npm|npx|pnpm|node)([^[:alnum:]_./-]|$)'; then
  allow
fi

# Only the first command may change directory. The pin is read from its target.
dest=
rest=$shown
cd_head='^[[:space:]]*cd[[:space:]]+[^;&|]*&&'
if printf '%s' "$command" | grep -Eq "$cd_head"; then
  dest=$(printf '%s' "$command" | sed -E 's/^[[:space:]]*cd[[:space:]]+([^;&|]*)&&.*/\1/; s/[[:space:]]+$//')
  # A single-quoted target is a literal path, so unwrap it.
  case $dest in
    \'*\') dest=${dest#\'}; dest=${dest%\'} ;;
  esac
  [ -n "$dest" ] || deny
  rest=$(printf '%s' "$command" | sed -E 's/^[[:space:]]*cd[[:space:]]+[^;&|]*&&[[:space:]]*//' | sed "s/'[^']*'//g")
fi
if printf '%s' "$rest" | grep -Eq '(^|[[:space:];&|(])(cd|pushd|popd)([[:space:]]|$)'; then
  deny
fi

# Only a bare nvm use selects the pin. Other flags or versions pick another Node.
if printf '%s' "$rest" | grep -Eq '^[[:space:]]*nvm use([[:space:]]+(--silent|--delete-prefix))*[[:space:]]*&&'; then
  allow
fi
# Any other nvm call can switch away from the pin, even when node -v matches.
if printf '%s' "$rest" | grep -Eq '(^|[[:space:];&|(])nvm([[:space:]]|$)'; then
  deny
fi

dir=$start
if [ -n "$dest" ]; then
  case $dest in
    *[\$\`\"\'~\(\)\ ]*|-*) deny ;;
    /*) dir=$dest ;;
    *) dir=${start%/}/$dest ;;
  esac
  # Try the cd itself, because -d resolves .. physically and Bash resolves it logically.
  (CDPATH= cd "$dir") 2>/dev/null || deny
fi
dir=$(CDPATH= cd "$dir" && pwd -P)
# A shell above the checkout has no pin of its own, so use the checkout's.
case $dir in
  "$repo"|"$repo"/*) ;;
  *) dir=$repo ;;
esac

pin=$(tr -d '[:space:]v' < "$repo/.nvmrc")
while [ "$dir" != "$repo" ] && [ "$dir" != / ] && [ ! -f "$dir/.nvmrc" ]; do
  dir=$(dirname "$dir")
done
if [ -f "$dir/.nvmrc" ]; then
  pin=$(tr -d '[:space:]v' < "$dir/.nvmrc")
fi
active=$(node -v 2>/dev/null | tr -d '[:space:]v')
if [ "$active" = "$pin" ]; then
  allow
fi
deny
