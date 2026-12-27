#!/usr/bin/env bash
# The app launches this sealed PIE directly from the package manager's native
# library directory. No editable app storage or system-wide helper is involved.
set -euo pipefail
if [[ $# -lt 2 ]]; then
  printf '%s\n' 'Usage: build.sh NDK_DIR JNI_LIBS_DIR [arm64-v8a] [x86_64]' >&2
  exit 2
fi
ndk=$(cd "$1" && pwd)
mkdir -p "$2"
out=$(cd "$2" && pwd)
shift 2
if [[ $# == 0 ]]; then set -- arm64-v8a x86_64; fi
case "$(uname -s)" in
  Linux) host=linux-x86_64 ;;
  Darwin) host=darwin-x86_64 ;;
  *) echo "Build the Android native engine on Linux, WSL or macOS" >&2; exit 2 ;;
esac
bin="$ndk/toolchains/llvm/prebuilt/$host/bin"
cd "$(dirname "$0")"
if ! grep -Eq '^Pkg.Revision[[:space:]]*=[[:space:]]*28\.2\.13676358[[:space:]]*$' "$ndk/source.properties"; then
  echo 'Expected Android NDK r28c (28.2.13676358)' >&2; exit 2
fi
target_dir=${CARGO_TARGET_DIR:-"$PWD/target"}
for abi in "$@"; do
  case "$abi" in
    arm64-v8a) triple=aarch64-linux-android; cargo_name=AARCH64_LINUX_ANDROID ;;
    x86_64) triple=x86_64-linux-android; cargo_name=X86_64_LINUX_ANDROID ;;
    *) echo 'Supported ABIs are arm64-v8a and x86_64' >&2; exit 2 ;;
  esac
  cc="$bin/${triple}29-clang"
  [[ -x "$cc" ]] || { echo 'Missing NDK compiler' >&2; exit 2; }
  env "CC_${triple//-/_}=$cc" "AR_${triple//-/_}=$bin/llvm-ar" \
    "CARGO_TARGET_${cargo_name}_LINKER=$cc" \
    cargo build --locked --release --no-default-features --target-dir "$target_dir" --target "$triple" --bin connect-android
  mkdir -p "$out/$abi"
  install -m 755 "$target_dir/$triple/release/connect-android" "$out/$abi/libconnect.so"
done
