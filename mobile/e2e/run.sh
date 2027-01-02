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
# The large-font test sets the Android text size to twice normal. Always set it back, also after a failure.
# big-amounts.yaml also makes the screen 360 points wide.
# largest-text-calendar.yaml sets the iPhone's text to its largest sizes.
reset_font() {
  if [ "$(uname)" != Darwin ]; then
    adb shell settings put system font_scale 1.0 || true
    adb shell wm density reset || true
  else
    xcrun simctl ui booted content_size large || true
  fi
}
trap 'reset_font; kill $api; tail -n 40 "$data/api.log"; rm -rf "$data"' EXIT
curl --silent --fail --max-time 5 --retry 30 --retry-delay 1 --retry-all-errors http://localhost:8000/health
export MAESTRO_CLI_NO_ANALYTICS=1 MAESTRO_DRIVER_STARTUP_TIMEOUT=900000
output="${OUTPUT:-mobile/e2e/output}"
run() {
  touch "$data/started"
  maestro test --test-output-dir "$output" "mobile/e2e/$1" | tee "$data/maestro.log"
}
# The iPhone simulator sometimes loses the end of a tap and cancels it, so the app never gets a full press.
# True only if that happened to the last touch of this attempt. An earlier attempt's log does not count.
touch_was_canceled() {
  [ "$(uname)" = Darwin ] || return 1
  local log
  log="$(find "$output" -path "*/${1%.yaml}/logs/device-simulator.log" -newer "$data/started" | head -n 1)"
  [ -n "$log" ] || return 1
  LC_ALL=C awk '/digitizer attached/ { lost = 0 } /canceling paths contacts: \[pathIndex/ { lost = 1 } END { exit !lost }' "$log"
}
restarts=2 # For the whole run.
# A failed step stops the tests, unless the simulator canceled the tap before it.
# On a slow machine, Maestro can also lose the simulator and quit without a failed step. Start over once then.
check() {
  local quit=0
  until run "$1"; do
    if ! grep -q "FAILED" "$data/maestro.log"; then
      if [ "$quit" -eq 1 ]; then exit 1; fi
      quit=1
      echo "Maestro stopped without a failed step. Starting over." >&2
    elif [ "$restarts" -gt 0 ] && touch_was_canceled "$1"; then
      restarts=$((restarts - 1))
      echo "::warning::The simulator canceled a tap in $1. Starting that part over. Restarts left: $restarts." >&2
      if [ "$1" = look-light.yaml ]; then # It continues from the screen where look-dark.yaml stops.
        appearance dark
        check look-dark.yaml
        appearance light
      fi
    else
      exit 1
    fi
  done
}
appearance() {
  if [ "$(uname)" = Darwin ]; then
    xcrun simctl ui booted appearance "$1"
  elif [ "$1" = dark ]; then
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
if [ "$(uname)" != Darwin ]; then
  # The phone's text at twice its size. Its pictures are kept with the others.
  adb shell am force-stop com.developerfromspace.cashflow
  sleep 5
  check large-font-sign-up.yaml
  adb shell settings put system font_scale 2.0
  check large-font.yaml
  # A narrow phone, 360 points wide, with slightly larger text: month amounts that would not fit are left out.
  adb shell settings put system font_scale 1.15
  adb shell wm density 480
  check big-amounts.yaml
  adb shell wm density reset
  adb shell settings put system font_scale 1.0
else
  # The iPhone's text at Accessibility Extra Extra Large (about 3.1 times): two-digit days must not be cut short.
  check large-font-sign-up.yaml
  check large-text-plan.yaml
  xcrun simctl ui booted content_size accessibility-extra-extra-large
  check largest-text-calendar.yaml
  xcrun simctl ui booted content_size large
fi
