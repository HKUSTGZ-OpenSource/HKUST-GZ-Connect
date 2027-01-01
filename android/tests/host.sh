#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
python3 tests/test_ui.py
python3 tests/test_guide.py
python3 tests/test_build_resources.py
python3 tests/test_startup_observation.py
python3 tests/test_instrumentation_result.py
java -m jdk.compiler/com.sun.tools.javac.Main -d "$work" -encoding UTF-8 \
  app/src/main/java/org/hkustgz/connect/CampusInput.java tests/InputContractTest.java
java -cp "$work" org.hkustgz.connect.InputContractTest
java -m jdk.compiler/com.sun.tools.javac.Main -d "$work" -encoding UTF-8 \
  app/src/main/java/org/hkustgz/connect/ReleaseVersion.java tests/UpdateVersionTest.java
java -cp "$work" org.hkustgz.connect.UpdateVersionTest
cd native
cargo fmt --all -- --check
cargo clippy --locked --all-targets --no-default-features -- -D warnings
cargo test --locked --no-default-features
