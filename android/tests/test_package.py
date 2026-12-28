"""Fault cases for already-built packages. Never read or use a release key."""
import argparse
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import verify


def rejects(operation, label):
    try:
        operation()
    except ValueError:
        print("PASS rejected", label)
        return
    raise AssertionError("did not reject " + label)


def checks(unsigned, signed, test_pin):
    expected = verify.verify(unsigned, None)
    assert test_pin != verify.release_pin()
    assert verify.verify(signed, test_pin) == expected
    rejects(lambda: verify.signature(signed, verify.release_pin()), "test certificate as release")
    rejects(lambda: verify.signature(signed, None), "signed input as unsigned")
    with TemporaryDirectory() as tmp, ZipFile(unsigned) as source:
        for name, value in [
            ("extra", b"fixture"), ("assets/builtin-resources.json", b"{}"),
            ("assets/network-integration.md", b"# Stale guide"),
            ("assets/THIRD_PARTY_NOTICES.txt", b"incomplete notices"),
            ("assets/THIRD_PARTY_NOTICES.txt", None),
            ("classes.dex", b"ConnectDeviceTest"), ("lib/x86_64/libconnect.so", b"ELF"),
            ("res/mipmap-nodpi-v4/ic_launcher.png", b"other")]:
            changed = Path(tmp) / "changed.apk"
            with ZipFile(changed, "w") as output:
                for item in source.namelist():
                    if name == item and value is None:
                        continue
                    output.writestr(item, value if name == item else source.read(item))
                if name == "extra":
                    output.writestr("assets/extra.txt", value)
            rejects(lambda: verify.payload(changed), "package mutation " + name)
        arm = bytearray(source.read("lib/arm64-v8a/libconnect.so"))
        rejects(lambda: verify.native(arm, 62), "ABI swap")
        import struct
        start, = struct.unpack_from("<Q", arm, 32)
        size, count = struct.unpack_from("<HH", arm, 54)
        for index in range(count):
            pos = start + index * size
            if struct.unpack_from("<I", arm, pos)[0] == 1:
                struct.pack_into("<Q", arm, pos + 48, 4096)
                break
        rejects(lambda: verify.native(arm, 183), "4 KiB ELF load alignment")
    print("verified disposable certificate and 12 package rejection cases")


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("unsigned", type=Path)
    cli.add_argument("signed", type=Path)
    cli.add_argument("test_pin")
    opts = cli.parse_args()
    checks(opts.unsigned, opts.signed, opts.test_pin)
