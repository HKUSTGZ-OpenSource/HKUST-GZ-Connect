#!/usr/bin/env bash
# Use a fresh private AVD. Never choose the first connected device.
set -euo pipefail
if [[ $# != 3 || ! $1 =~ ^(29|36)$ ]]; then
  echo "Usage: emulator.sh 29|36 TEST_APK_DIR REPORT_DIR" >&2
  exit 2
fi
api=$1
name="connect-qa-$api"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
if ! [[ -r /dev/kvm && -w /dev/kvm ]]; then
  echo "A KVM-enabled, disposable Linux emulator host is required." >&2
  exit 1
fi
if adb devices | grep -q '^emulator-5554[[:space:]]'; then
  echo "Reserved emulator port is already in use." >&2
  exit 1
fi
work=$(mktemp -d)
export ANDROID_AVD_HOME="$work/avd"
mkdir "$ANDROID_AVD_HOME"
pid=
cleanup() {
  if [[ -n $pid ]] && kill -0 "$pid" 2>/dev/null; then
    timeout 10 adb -s emulator-5554 emu kill >/dev/null 2>&1 || true
    for _ in {1..20}; do
      kill -0 "$pid" 2>/dev/null || break
      sleep 1
    done
    kill "$pid" 2>/dev/null || true
  fi
  if [[ -n $pid ]]; then wait "$pid" || true; fi
  rm -rf "$work"
}
trap cleanup EXIT
printf 'no\n' | avdmanager create avd -n "$name" -k "system-images;android-$api;default;x86_64" -d pixel_4
emulator -avd "$name" -port 5554 -no-window -no-audio -no-boot-anim -no-snapshot \
  -accel on -gpu swiftshader -memory 2048 -cores 2 -no-metrics >"$work/emulator.log" 2>&1 &
pid=$!
deadline=$((SECONDS + 300))
while [[ $(timeout 8 adb -s emulator-5554 shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true) != 1 ]]; do
  if ! kill -0 "$pid" 2>/dev/null || (( SECONDS >= deadline )); then
    echo "Emulator failed to boot on API $api" >&2
    grep -E '^(ERROR|PANIC|FATAL)' "$work/emulator.log" | tail -n 8 >&2 || true
    exit 1
  fi
  sleep 3
done
python3 "$(dirname "$0")/run.py" "$api" "$2" "$3"
