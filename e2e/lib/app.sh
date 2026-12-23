# The app under test, as run.sh starts and stops it. Sourced, not run.
# The pid file holds the pid and when that process started, so a pid the system has since given to something else is never signalled.

process_started() { ps -o lstart= -p "$1" 2>/dev/null || true; }

record_app() { # pid, pidfile
  printf '%s\n%s\n' "$1" "$(process_started "$1")" > "$2"
}

stop_recorded_app() { # pidfile
  local file="$1" pid started
  [ -f "$file" ] || return 0
  pid="$(sed -n 1p "$file")"; started="$(sed -n 2p "$file")"
  rm -f "$file"
  # Same pid, same start time and still a Next process: anything else is left alone (the port check that follows refuses if our app is still there).
  # A file with no start time, or a process that is gone, fails one of the two.
  [ "$(process_started "$pid")" = "$started" ] || return 0
  case "$(ps -o command= -p "$pid" 2>/dev/null)" in *next*) ;; *) return 0 ;; esac
  pkill -P "$pid" 2>/dev/null || true
  kill "$pid" 2>/dev/null || true
  sleep 1
}

wait_until_ready() { # url, pid, seconds, log
  local deadline=$((SECONDS + $3)) left
  while left=$((deadline - SECONDS)); [ "$left" -gt 0 ]; do
    kill -0 "$2" 2>/dev/null || { echo "The app exited before it was ready:" >&2; tail -n 20 "$4" >&2; return 1; }
    # Each request is bounded, so one that stalls cannot outlast the deadline.
    if curl -sf -o /dev/null --max-time "$((left < 5 ? left : 5))" "$1"; then return 0; fi
    sleep 1
  done
  echo "The app did not answer on $1 within $3 seconds:" >&2; tail -n 20 "$4" >&2; return 1
}
