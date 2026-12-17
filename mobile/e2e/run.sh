#!/usr/bin/env bash
# Starts a temporary API and runs the phone tests on the simulator or emulator that is already open.
set -euo pipefail
cd "$(dirname "$0")/../.."
unset DATABASE_URL # Never test against a real database.
busy=0
curl --silent --max-time 5 --output /dev/null http://localhost:8000 || busy=$?
if [ "$busy" -ne 7 ]; then # 7 means that nothing is listening.
  echo "Port 8000 is in use. Stop the program using it, then try again." >&2
  exit 1
fi
data="$(mktemp -d)"
DATABASE_PATH="$data/e2e.sqlite" AUTH_RATE_LIMIT_MAX_ATTEMPTS=100 \
  python -m uvicorn backend.api:app --port 8000 --no-access-log --ws none >"$data/api.log" 2>&1 &
api=$!
trap 'kill $api; tail -n 40 "$data/api.log"; rm -rf "$data"' EXIT
curl --silent --fail --max-time 5 --retry 30 --retry-delay 1 --retry-all-errors http://localhost:8000/health
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_DRIVER_STARTUP_TIMEOUT=900000
run() {
  maestro test --test-output-dir "${OUTPUT:-mobile/e2e/output}" "mobile/e2e/$1" | tee "$data/maestro.log"
}
# On a slow machine, Maestro can lose the simulator and quit. Start over once, but never after a failed step.
check() {
  if run "$1"; then return; fi
  if grep -q "FAILED" "$data/maestro.log"; then exit 1; fi
  echo "Maestro stopped without a failed step. Starting over." >&2
  run "$1"
}
appearance() {
  if [ "$(uname)" = Darwin ]; then
    xcrun simctl ui booted appearance "$1"
    return
  fi
  # Android can still be closing the app when the next test opens it, and then kills the new copy too.
  adb shell am force-stop com.developerfromspace.cashflow
  sleep 5
  if [ "$1" = dark ]; then
    adb shell cmd uimode night yes
  else
    adb shell cmd uimode night no
  fi
}
check plan.yaml
if [ "$(uname)" != Darwin ]; then
  # Android can still be closing the app when the next test opens it, and then kills the new copy too.
  # Not before look-light.yaml, which needs the app to stay open.
  adb shell am force-stop com.developerfromspace.cashflow
  sleep 5
fi
appearance dark
check look-dark.yaml
appearance light
check look-light.yaml
