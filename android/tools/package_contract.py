"""Shared paths and version identity. No Gradle, network fetches or signing credentials."""
import json
import os
from pathlib import Path
import re
import subprocess


ROOT = Path(__file__).resolve().parents[2]
ANDROID = ROOT / "android"
APP = ANDROID / "app/src/main"
SDK = Path(os.environ.get("ANDROID_HOME", "/missing-android-sdk"))
BUILD = SDK / "build-tools/36.0.0"
PLATFORM = SDK / "platforms/android-36/android.jar"
ABIS = {"arm64-v8a": 183, "x86_64": 62}
CREST = ROOT / "desktop/assets/hkust-gz-favicon.png"
CATALOG = ROOT / "desktop/assets/profiles/hkustgz/builtin-resources.json"
NOTICES = ROOT / "independent/THIRD_PARTY_NOTICES.txt"
PACKAGE = "org.hkustgz.connect"


def require(value, message):
    if not value:
        raise ValueError(message)


def version():
    name = json.loads((ROOT / "desktop/package.json").read_text())["version"]
    lock = json.loads((ROOT / "desktop/package-lock.json").read_text())
    require(name == lock["version"] == lock["packages"][""]["version"], "version/lock mismatch")
    require(re.fullmatch(r"[1-9][0-9]{0,3}\.(?:0|[1-9][0-9]{0,2})\.(?:0|[1-9][0-9]{0,2})", name),
            "expected a stable release version")
    major, minor, patch = map(int, name.split("."))
    code = major * 1_000_000 + minor * 1_000 + patch
    require(1 <= code <= 2_100_000_000, "versionCode out of range")
    return name, code


def run(*args, capture=False):
    # Deliberately exclude any signing configuration, including inherited CI secrets.
    env = {key: value for key, value in os.environ.items() if not key.startswith("ANDROID_KEYSTORE_")}
    env["LC_ALL"] = "C"
    return subprocess.run(args, check=True, env=env, stdout=subprocess.PIPE if capture else None,
                          text=True, encoding="utf-8").stdout
