"""Independent APK topology, Android component, native, alignment and signing checks."""
import argparse
import hashlib
from pathlib import Path
import re
import struct
from tempfile import TemporaryDirectory
from zipfile import ZipFile

from package_contract import ABIS, ANDROID, APP, BUILD, CATALOG, CREST, NOTICES, PACKAGE, require, run, version
import network_guide

NATIVES = {f"lib/{abi}/libconnect.so": machine for abi, machine in ABIS.items()}
PERMISSIONS = {"INTERNET", "ACCESS_NETWORK_STATE", "FOREGROUND_SERVICE",
               "FOREGROUND_SERVICE_SYSTEM_EXEMPTED", "POST_NOTIFICATIONS"}
MARKERS = (b"HKUSTGZ_TEST_ONLY_ENGINE_LIFECYCLE_V1", b"ConnectDeviceTest",
           b"PlatformContractTest", b"InputContractTest", b"GuideDeviceCheck", b"junit/",
           b"android/test/InstrumentationTestRunner")
PRIVATE_MATERIAL = re.compile(rb"-----BEGIN (?:[A-Z0-9-]+ )*PRIVATE KEY-----")


def release_pin():
    value = (ANDROID / "release-cert.sha256").read_text().strip()
    require(re.fullmatch("[a-f0-9]{64}", value), "invalid release certificate pin")
    return value


def native(data, machine):
    require(data[:6] == b"\x7fELF\x02\x01", "expected little-endian ELF64")
    kind, arch = struct.unpack_from("<HH", data, 16)
    require(kind == 3 and arch == machine, "wrong Android ABI or file type")
    offset, = struct.unpack_from("<Q", data, 32)
    size, count = struct.unpack_from("<HH", data, 54)
    require(size == 56 and 0 < count <= 128, "invalid ELF program table")
    loads = 0
    interpreter = False
    for i in range(count):
        typ, flags, pos, addr, _, amount, _, align = struct.unpack_from("<IIQQQQQQ", data, offset+i*size)
        require(pos + amount <= len(data), "ELF segment outside program")
        if typ == 1:
            loads += 1
            require(align >= 16384 and not align & (align-1) and pos % align == addr % align,
                    "native load not aligned to 16 KiB")
            require((flags & 3) != 3, "writable executable load")
        elif typ == 3:
            interpreter = data[pos:pos+amount] == b"/system/bin/linker64\x00"
        elif typ == 0x6474e551:
            require(not flags & 1, "executable stack")
    require(interpreter and loads >= 2, "missing Android PIE interpreter or loads")
    with TemporaryDirectory() as directory:
        path = Path(directory) / "engine"
        path.write_bytes(data)
        dyn = run("readelf", "-W", "-d", path, capture=True)
    libs = set(re.findall(r"Shared library: \[([^\]]+)\]", dyn))
    require("libc.so" in libs and libs <= {"libc.so", "libdl.so", "libm.so", "liblog.so", "libandroid.so"},
            "unapproved native dependencies")
    require(not re.search(r"\((RPATH|RUNPATH|TEXTREL)\)", dyn), "unapproved ELF loader attributes")


def manifest(apk):
    badging = run(BUILD / "aapt", "dump", "badging", apk, capture=True)
    name, code = version()
    for value in [f"package: name='{PACKAGE}' versionCode='{code}' versionName='{name}'",
                  "sdkVersion:'29'", "targetSdkVersion:'36'", "compileSdkVersion='36'",
                  f"launchable-activity: name='{PACKAGE}.MainActivity'",
                  "application-label:'HKUST(GZ) Connect'", "application-label-zh:'HKUST(GZ) Connect'"]:
        require(value in badging, "unexpected package, SDK or localized application identity")
    perms = re.findall(r"^uses-permission: name='([^']+)'", badging, re.M)
    require(sorted(perms) == sorted(f"android.permission.{p}" for p in PERMISSIONS),
            "application permission drift")
    xml = run(BUILD / "aapt", "dump", "xmltree", apk, "AndroidManifest.xml", capture=True)
    components = re.findall(r"E: (activity|activity-alias|service|instrumentation|provider|receiver) ", xml)
    require(components == ["activity", "service"], "unexpected Android component")
    require("debuggable" not in xml and "testOnly" not in xml and "uses-permission-sdk-" not in xml,
            "unexpected test or conditional manifest flag")
    app, service = xml.split("E: service ")
    def field(part, key, value):
        seen = re.findall(r"android:" + key + r"\(0x[0-9a-f]+\)=([^\n]+)", part)
        require(seen == [value], "unexpected manifest field " + key)
    for key in ["allowBackup", "usesCleartextTraffic"]:
        field(app, key, "(type 0x12)0x0")
    for key in ["extractNativeLibs", "exported"]:
        field(app, key, "(type 0x12)0xffffffff")
    field(service, "exported", "(type 0x12)0x0")
    field(service, "foregroundServiceType", "(type 0x11)0x400")
    field(service, "permission", '"android.permission.BIND_VPN_SERVICE" (Raw: "android.permission.BIND_VPN_SERVICE")')
    field(service, "value", "(type 0x12)0x0")
    for word in [".CampusVpnService", "android.net.VpnService", "android.net.VpnService.SUPPORTS_ALWAYS_ON"]:
        require(f'="{word}"' in service, "wrong VPN service boundary")


def payload(apk):
    expected = {"AndroidManifest.xml", "resources.arsc", "classes.dex", "assets/network-integration.md",
                "assets/builtin-resources.json", "assets/THIRD_PARTY_NOTICES.txt",
                "res/mipmap-nodpi-v4/ic_launcher.png", *NATIVES}
    for folder in ("layout", "drawable", "xml"):
        expected.update(f"res/{folder}/{p.name}" for p in (APP / "res" / folder).glob("*.xml"))
    result = {}
    with ZipFile(apk) as z:
        names = z.namelist()
        require(len(set(names)) == len(names) and set(names) == expected, "APK topology or fixture drift")
        require(sum(info.file_size for info in z.infolist()) < 128*1024*1024, "oversize APK payload")
        for name in names:
            data = z.read(name)
            require(not any(marker in data for marker in MARKERS) and not PRIVATE_MATERIAL.search(data),
                    "forbidden fixture or private material")
            result[name] = hashlib.sha256(data).hexdigest()
            if name in NATIVES:
                native(data, NATIVES[name])
            elif name == "assets/builtin-resources.json":
                require(data == CATALOG.read_bytes(), "reviewed catalog mismatch")
            elif name == "assets/network-integration.md":
                require(data == network_guide.document(), "offline Markdown mismatch")
            elif name == "assets/THIRD_PARTY_NOTICES.txt":
                require(data == NOTICES.read_bytes(), "TLS provider notices mismatch")
            elif name.endswith("ic_launcher.png"):
                require(data == CREST.read_bytes(), "reviewed crest mismatch")
            elif name == "classes.dex":
                for cls in ["MainActivity", "CampusConnection", "CampusVpnService", "EngineProcess"]:
                    require(f"Lorg/hkustgz/connect/{cls};".encode() in data, "missing Android entrypoint")
    return result


def signature(apk, pin):
    if pin is None:
        with ZipFile(apk) as z, apk.open("rb") as f:
            f.seek(z.start_dir-16)
            require(f.read(16) != b"APK Sig Block 42", "signed input supplied as unsigned")
        return
    require(re.fullmatch("[a-f0-9]{64}", pin), "invalid test certificate pin")
    # Ask apksigner to exercise both schemes. With minSdk 29 it normally skips v2.
    # This verification range does not alter the manifest's minimum install version.
    report = run(BUILD / "apksigner", "verify", "--verbose", "--print-certs",
                 "--min-sdk-version", "24", apk, capture=True)
    actual = re.findall(r"^Signer #\d+ certificate SHA-256 digest: ([a-f0-9]+)$", report, re.M)
    require(actual == [pin], "unexpected certificate identity")
    for v in [2, 3]:
        require(f"Verified using v{v} scheme (APK Signature Scheme v{v}): true" in report,
                "missing v2 or v3 APK signature")


def verify(apk, pin):
    require(apk.is_file() and not apk.is_symlink(), "expected a regular APK")
    run(BUILD / "zipalign", "-c", "-P", "16", "4", apk)
    manifest(apk)
    result = payload(apk)
    signature(apk, pin)
    print("APK verified", apk.name, "sha256", hashlib.sha256(apk.read_bytes()).hexdigest(),
          "certificate", pin or "UNSIGNED", "ABIs", ",".join(ABIS), "ELF page alignment >= 16 KiB")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--unsigned", action="store_true")
    mode.add_argument("--release", action="store_true")
    mode.add_argument("--test-cert", help="disposable signer pin for isolated emulator tests")
    args = parser.parse_args()
    verify(args.apk, release_pin() if args.release else args.test_cert)
