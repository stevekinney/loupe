#!/bin/sh
# loupe-hold: the one command a host's hook entries name. It finds the newest installed Loupe, runs its hold with
# the hook's input, and prints the answer. It is separate from Loupe so that a Loupe release never changes the
# hook entries, which a host may ask its owner to trust again when they change.
#
# Install it as ~/.local/bin/loupe-hold and name it in each entry as: loupe-hold --host claude  (or codex)
#
# Whatever goes wrong (no Loupe, no runtime, a crash, no answer in time, an answer that is not one line in
# braces, nowhere to keep the answer) it prints {} and exits 0, which tells the host to carry on. Remove the
# entry that names it and the hold is off.
#
#   LOUPE_HOLD_SCRIPT   the script to run, instead of the newest installed one
#   LOUPE_HOLD_ROOTS    plugin cache folders to search, separated by colons
#   LOUPE_HOLD_RUNTIME  the runtime to run it with
#   LOUPE_HOLD_LIMIT    seconds to wait for an answer (9 by default; a host waits 10)

allow() {
  printf '{}\n'
  exit 0
}

# Keep the hook's input on its own descriptor: a shell gives a background command an empty standard input.
# Started with no standard input at all, the copy below would end this script with an error, which a host can
# read as a refusal. An empty input is used instead, and the hold logs that it could not be read.
( exec 3<&0 ) 2>/dev/null || exec </dev/null
exec 3<&0

limit=${LOUPE_HOLD_LIMIT:-9}
case $limit in '' | *[!0-9]*) limit=9 ;; esac

script=${LOUPE_HOLD_SCRIPT:-}
if [ -z "$script" ]; then
  roots=${LOUPE_HOLD_ROOTS:-"$HOME/.claude/plugins/cache:$HOME/.codex/plugins/cache"}
  best_major=-1
  best_minor=-1
  best_patch=-1
  while [ -n "$roots" ]; do
    root=${roots%%:*}
    case $roots in *:*) roots=${roots#*:} ;; *) roots= ;; esac
    [ -n "$root" ] || continue
    for candidate in "$root"/*/loupe/*/scripts/ui-hold.mjs; do
      [ -f "$candidate" ] || continue
      version=${candidate%/scripts/ui-hold.mjs}
      version=${version##*/}
      # Three plain numbers only. A pre-release or a folder of another shape is never picked.
      case $version in *[!0-9.]* | *.*.*.* | .* | *. | *..*) continue ;; *.*.*) ;; *) continue ;; esac
      major=${version%%.*}
      rest=${version#*.}
      minor=${rest%%.*}
      patch=${rest#*.}
      if [ "$major" -gt "$best_major" ] ||
        { [ "$major" -eq "$best_major" ] && [ "$minor" -gt "$best_minor" ]; } ||
        { [ "$major" -eq "$best_major" ] && [ "$minor" -eq "$best_minor" ] && [ "$patch" -gt "$best_patch" ]; }; then
        best_major=$major
        best_minor=$minor
        best_patch=$patch
        script=$candidate
      fi
    done
  done
fi
[ -n "$script" ] && [ -f "$script" ] || allow

runtime=${LOUPE_HOLD_RUNTIME:-}
if [ -z "$runtime" ]; then
  # Full paths first: a version manager's shim can refuse to run in a project that pins another version.
  for candidate in /opt/homebrew/bin/node /usr/local/bin/node /usr/bin/node "$HOME/.bun/bin/bun" /opt/homebrew/bin/bun /usr/local/bin/bun; do
    if [ -x "$candidate" ]; then
      runtime=$candidate
      break
    fi
  done
fi
[ -n "$runtime" ] || runtime=$(command -v node 2>/dev/null) || runtime=$(command -v bun 2>/dev/null) || allow
[ -x "$runtime" ] || allow

# The hold reads the project's folder from the hook's input, so it need not run there, where a runtime could
# pick up the project's own settings.
case $script in /*) ;; *) script=$PWD/$script ;; esac
case $runtime in /*) ;; *) runtime=$PWD/$runtime ;; esac
cd / 2>/dev/null

newline='
'

# The answer goes to a file and not through a pipe. A runtime that is a wrapper, as a version manager's shim is,
# can leave the script running after the wrapper is stopped, and a pipe would then stay open, and this command
# waiting on it, for as long as the script went on.
answer=$(mktemp 2>/dev/null) || allow
trap 'rm -f "$answer"' EXIT
trap 'exit 0' HUP INT TERM

"$runtime" "$script" "$@" <&3 3<&- >"$answer" 2>/dev/null &
child=$!
(
  # The watchdog. It holds none of this command's descriptors, so whatever reads the answer never waits on it.
  # Told to stop, it stops its timer and waits for it to end. A process that has ended stays in the process
  # table until its parent collects it. Left behind, the timer would pass to the first process of the system, and
  # in a container whose first process collects nothing it would stay in the table for good.
  stop=
  nap=
  trap 'stop=1; [ -z "$nap" ] || kill "$nap" 2>/dev/null' TERM
  sleep "$limit" &
  nap=$!
  # It was told to stop before it knew its timer.
  [ -z "$stop" ] || kill "$nap" 2>/dev/null
  wait "$nap"
  if [ -n "$stop" ]; then
    # Being told to stop ends the wait above at once, before the timer has ended.
    wait "$nap" 2>/dev/null
    exit 0
  fi
  kill -9 "$child" 2>/dev/null
) </dev/null >/dev/null 2>&1 3<&- &
watchdog=$!
# A shell reports a child it sees stopped. That report is not the hook's to make.
wait "$child" 2>/dev/null
code=$?
kill "$watchdog" 2>/dev/null
# The watchdog is collected too, for the same reason as its timer.
wait "$watchdog" 2>/dev/null

[ "$code" = 0 ] || allow
output=$(cat "$answer" 2>/dev/null)
# The hold answers with one line in braces. Anything else was cut short or is something else's words.
case $output in
  *"$newline"*) allow ;;
  '{'*'}') printf '%s\n' "$output" ;;
  *) allow ;;
esac
exit 0
