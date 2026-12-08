#!/usr/bin/env bash
# Stands in for the service "murtaza-test": the server container has no systemd.
# Usage: murtaza-test.sh start|stop|restart|status
#   ~/murtaza-test/caddy/Caddyfile        Caddy config (required)
#   ~/murtaza-test/app/3-build/front-desk the app; started only if this folder exists
#   ~/murtaza-test/app.env                optional KEY=value lines for the app; never printed
#   ~/murtaza-test/run/*.pid, logs/*.log  pid files and logs
# CADDY_BIN (default ~/.local/bin/caddy) and NPM_BIN (default npm) override the binaries.
# No ps or pkill in the container: liveness is checked with kill -0 on the pid files.
set -euo pipefail

base="$HOME/murtaza-test"
run_dir="$base/run"
log_dir="$base/logs"
caddyfile="$base/caddy/Caddyfile"
app_dir="$base/app/3-build/front-desk"
app_env="$base/app.env"
caddy_bin="${CADDY_BIN:-$HOME/.local/bin/caddy}"
npm_bin="${NPM_BIN:-npm}"

# Each background job gets its own process group, so stop can end npm and its children together.
set -m

pid_of() { # prints the pid if the process is alive; returns 1 otherwise
  local f="$run_dir/$1.pid" pid
  [ -f "$f" ] || return 1
  pid=$(cat "$f")
  [[ "$pid" =~ ^[0-9]+$ ]] && kill -0 "$pid" 2>/dev/null && echo "$pid"
}

# Exports KEY=value lines from app.env without running them as shell code.
load_app_env() {
  local line key value n=0
  while IFS= read -r line || [ -n "$line" ]; do
    n=$((n + 1))
    [[ "$line" =~ ^[[:space:]]*(#|$) ]] && continue
    if [[ "$line" =~ ^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]]; then
      key="${BASH_REMATCH[2]}"; value="${BASH_REMATCH[3]}"
      if [[ "$value" =~ ^\"(.*)\"$ ]] || [[ "$value" =~ ^\'(.*)\'$ ]]; then value="${BASH_REMATCH[1]}"; fi
      export "$key=$value"
    else
      echo "app.env line $n is not KEY=value; skipped" >&2
    fi
  done < "$app_env"
}

started_ok() { # $1 name, $2 pid: fail if the process died right after starting
  sleep 1
  if kill -0 "$2" 2>/dev/null; then
    echo "$1: started (pid $2)"
  else
    rm -f "$run_dir/$1.pid"
    echo "$1: exited at once; see $log_dir/$1.log" >&2
    return 1
  fi
}

start_caddy() {
  local pid
  if pid=$(pid_of caddy); then echo "caddy: already running (pid $pid)"; return; fi
  [ -x "$caddy_bin" ] || { echo "caddy: no executable at $caddy_bin (set CADDY_BIN)" >&2; return 1; }
  [ -f "$caddyfile" ] || { echo "caddy: missing $caddyfile" >&2; return 1; }
  nohup "$caddy_bin" run --config "$caddyfile" --adapter caddyfile \
    </dev/null >>"$log_dir/caddy.log" 2>&1 &
  echo $! > "$run_dir/caddy.pid"
  started_ok caddy $!
}

start_app() {
  local pid
  if [ ! -d "$app_dir" ]; then echo "app: skipped, $app_dir does not exist"; return; fi
  if pid=$(pid_of app); then echo "app: already running (pid $pid)"; return; fi
  command -v "$npm_bin" >/dev/null || { echo "app: $npm_bin not found (set NPM_BIN)" >&2; return 1; }
  (
    cd "$app_dir"
    if [ -f "$app_env" ]; then load_app_env; fi
    exec nohup "$npm_bin" start
  ) </dev/null >>"$log_dir/app.log" 2>&1 &
  echo $! > "$run_dir/app.pid"
  started_ok app $!
}

stop_one() {
  local name=$1 f="$run_dir/$1.pid" pid _
  if ! pid=$(pid_of "$name"); then
    [ -f "$f" ] && { rm -f "$f"; echo "$name: not running, removed stale pid file"; return; }
    echo "$name: not running"; return
  fi
  # Signal the whole process group (npm -> tsx -> node); fall back to the pid alone.
  kill -TERM -- "-$pid" 2>/dev/null || kill -TERM "$pid" 2>/dev/null || true
  for _ in $(seq 1 50); do
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.2
  done
  if kill -0 "$pid" 2>/dev/null; then
    kill -KILL -- "-$pid" 2>/dev/null || kill -KILL "$pid" 2>/dev/null || true
    echo "$name: did not stop in 10s, killed"
  fi
  rm -f "$f"
  echo "$name: stopped (was pid $pid)"
}

status_one() {
  local pid
  if pid=$(pid_of "$1"); then echo "$1: running (pid $pid)"; else echo "$1: stopped"; fi
}

do_start() { mkdir -p "$run_dir" "$log_dir"; start_app; start_caddy; }
do_stop() { stop_one caddy; stop_one app; }

case "${1:-}" in
  start)   do_start ;;
  stop)    do_stop ;;
  restart) do_stop; do_start ;;
  status)  status_one caddy; status_one app ;;
  *) echo "usage: $(basename "$0") start|stop|restart|status" >&2; exit 2 ;;
esac
