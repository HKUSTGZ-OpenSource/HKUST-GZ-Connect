"""Sign all three emulator APKs with one throwaway key, then discard that key."""
from hashlib import sha256
import os
from pathlib import Path
import secrets
import subprocess
import sys
from tempfile import TemporaryDirectory

ANDROID = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ANDROID / "tools"))
from package_contract import BUILD, require
from verify import release_pin, signature


def sign_for_emulator(source, target):
    require(not any(key.startswith("ANDROID_KEYSTORE_") for key in os.environ),
            "emulator checks must never receive a production key")
    target.mkdir(parents=True, exist_ok=False)
    with TemporaryDirectory() as tmp:
        key = Path(tmp) / "device-test.p12"
        env = dict(os.environ, CONNECT_TEST_UNLOCK=secrets.token_hex(24))
        subprocess.run(["keytool", "-genkeypair", "-noprompt", "-alias", "connect-device-test",
                        "-dname", "CN=Disposable Device Check", "-keystore", key, "-storetype", "PKCS12",
                        "-storepass:env", "CONNECT_TEST_UNLOCK", "-keyalg", "RSA",
                        "-keysize", "2048", "-validity", "3"], env=env, check=True)
        cert = subprocess.check_output(["keytool", "-exportcert", "-keystore", key,
                                        "-storepass:env", "CONNECT_TEST_UNLOCK", "-alias",
                                        "connect-device-test"], env=env)
        pin = sha256(cert).hexdigest()
        require(pin != release_pin(), "unexpected production signing identity")
        for original, name in [("hkustgzconnect-android-unsigned.apk", "app.apk"),
                               ("prior.apk", "prior.apk"), ("instrumentation.apk", "instrumentation.apk")]:
            subprocess.run([BUILD / "apksigner", "sign", "--ks", key,
                            "--ks-pass", "env:CONNECT_TEST_UNLOCK",
                            "--v1-signing-enabled", "false", "--v2-signing-enabled", "true",
                            "--v3-signing-enabled", "true", "--v4-signing-enabled", "false",
                            "--out", target / name, source / original], env=env, check=True)
            signature(target / name, pin)
    return pin


if __name__ == "__main__":
    src, dest = map(Path, sys.argv[1:])
    thumbprint = sign_for_emulator(src, dest)
    subprocess.run([sys.executable, ANDROID / "tests/test_package.py",
                    src / "hkustgzconnect-android-unsigned.apk", dest / "app.apk", thumbprint],
                   check=True)
