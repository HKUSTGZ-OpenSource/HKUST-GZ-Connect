#!/usr/bin/env bash
# Use a fresh private AVD. Never choose the first connected device.
set -euo pipefail
if [[ $# != 3 || ! $1 =~ ^(29|36)$ ]]; then
  echo "Usage: emulator.sh 29|36 TEST_APK_DIR REPORT_DIR" >&2
  exit 2
fi
api=$1
name="connect-qa-$api"
# ADB can still list the previous AVD after its process has been reaped.
port=5554
if [[ $api == 36 ]]; then port=5556; fi
serial="emulator-$port"
export PATH="$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
if ! [[ -r /dev/kvm && -w /dev/kvm ]]; then
  echo "A KVM-enabled, disposable Linux emulator host is required." >&2
  exit 1
fi
devices=$(adb devices)
if grep -q "^${serial}[[:space:]]" <<<"$devices"; then
  echo "Reserved emulator port is already in use." >&2
  exit 1
fi
work=$(mktemp -d)
export ANDROID_AVD_HOME="$work/avd"
mkdir "$ANDROID_AVD_HOME"
pid=
cleanup() {
  local status=$? result=0 failed=0
  trap - EXIT
  # Signal only our Linux launcher child. A stale serial may identify another AVD.
  if [[ -n $pid ]]; then
    kill -TERM "$pid" 2>/dev/null || failed=1
    for _ in {1..20}; do
      kill -0 "$pid" 2>/dev/null || break
      sleep 1
    done
    if kill -0 "$pid" 2>/dev/null; then
      kill -KILL "$pid" 2>/dev/null || true
      failed=1
    fi
    wait "$pid" || result=$?
    if (( result != 0 && result != 143 )); then failed=1; fi
  fi
  rm -rf "$work" || failed=1
  if (( failed )); then
    echo "Emulator cleanup failed on API $api" >&2
    if (( status == 0 )); then status=1; fi
  fi
  exit "$status"
}
trap cleanup EXIT
printf 'no\n' | avdmanager create avd -n "$name" -k "system-images;android-$api;default;x86_64" -d pixel_4
emulator -avd "$name" -port "$port" -no-window -no-audio -no-boot-anim -no-snapshot \
  -accel on -gpu swiftshader -memory 2048 -cores 2 -no-metrics >"$work/emulator.log" 2>&1 &
pid=$!
deadline=$((SECONDS + 300))
while :; do
  if ! kill -0 "$pid" 2>/dev/null || (( SECONDS >= deadline )); then
    echo "Emulator failed to boot on API $api" >&2
    grep -E '^(ERROR|PANIC|FATAL)' "$work/emulator.log" | tail -n 8 >&2 || true
    exit 1
  fi
  avd=$(timeout 8 adb -s "$serial" emu avd name 2>/dev/null | tr -d '\r' | head -n 1 || true)
  if [[ $avd == "$name" ]] &&
     [[ $(timeout 8 adb -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true) == 1 ]]; then
    break
  fi
  sleep 3
done
python3 "$(dirname "$0")/run.py" "$api" "$2" "$3" "$serial"
