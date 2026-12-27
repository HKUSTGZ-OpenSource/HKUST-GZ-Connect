"""Sign a verified tag APK in an isolated release job. Never used for emulator keys."""
import base64
from hashlib import sha256
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

from package_contract import BUILD, ROOT, require, run, version
from verify import release_pin, verify

ALIAS = "hkustgz-connect-release"


def sign(apk, destination):
    encoded = os.environ.pop("ANDROID_KEYSTORE_BASE64", "")
    password = os.environ.pop("ANDROID_KEYSTORE_PASSWORD", "")
    require(encoded and password and "\n" not in password and "\r" not in password,
            "missing or invalid release signing input")
    name, _ = version()
    if os.environ.get("GITHUB_ACTIONS") == "true":
        require(os.environ.get("GITHUB_REF") == "refs/tags/v" + name, "not an exact release tag")
        require(os.environ.get("GITHUB_SHA") == run("git", "-C", ROOT, "rev-parse", "HEAD",
                                                    capture=True).strip(), "release source mismatch")
    pin = release_pin()
    data = verify(apk, None)
    destination.mkdir(parents=True, exist_ok=True)
    require(not destination.is_symlink() and not any(destination.iterdir()), "expected an empty output")
    filename = "hkustgzconnect-" + name + "-android.apk"
    with TemporaryDirectory() as work:
        store = Path(work) / "release.p12"
        with store.open("xb") as f:
            os.chmod(store, 0o600)
            f.write(base64.b64decode(encoded, validate=True))
        entry = (password + "\n").encode("utf-8")
        # Inspect the public certificate before using the key on any package.
        cert = subprocess.run(["keytool", "-exportcert", "-storetype", "PKCS12", "-alias", ALIAS,
                               "-keystore", store], input=entry, capture_output=True)
        require(cert.returncode == 0 and sha256(cert.stdout).hexdigest() == pin,
                "release key does not match approved certificate")
        signed = Path(work) / filename
        proc = subprocess.run([BUILD / "apksigner", "sign", "--ks", store,
            "--ks-type", "PKCS12", "--ks-key-alias", ALIAS, "--ks-pass", "stdin",
            "--key-pass", "stdin", "--v1-signing-enabled", "false", "--v2-signing-enabled", "true",
            "--v3-signing-enabled", "true", "--v4-signing-enabled", "false",
            "--out", signed, apk], input=entry + entry, capture_output=True)
        require(proc.returncode == 0, "release signing failed")
        require(verify(signed, pin) == data, "signing changed APK payload")
        with (destination / filename).open("xb") as result:
            result.write(signed.read_bytes())


if __name__ == "__main__":
    if len(sys.argv) != 3:
        raise SystemExit("usage: sign.py UNSIGNED_APK EMPTY_OUTPUT_DIRECTORY")
    try:
        sign(Path(sys.argv[1]), Path(sys.argv[2]))
    except Exception:
        # Never include tool output or exception arguments from the signing boundary.
        raise SystemExit("Android signing refused. Check source, input APK, protected key and public pin.") from None
