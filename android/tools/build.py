"""Build unsigned APKs with Android SDK command-line tools and the locked Rust build."""
import argparse
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from package_contract import ANDROID, APP, ABIS, BUILD, CATALOG, CREST, NOTICES, PLATFORM, SDK, run, version
import network_guide
from verify import verify


def resources(stage, output, code):
    name, _ = version()
    icon = stage / "res/mipmap-nodpi/ic_launcher.png"
    asset = stage / "assets/builtin-resources.json"
    for source, dest in [(CREST, icon), (CATALOG, asset),
                         (NOTICES, asset.parent / NOTICES.name)]:
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, dest)
    (asset.parent / network_guide.NAME).write_bytes(network_guide.document())
    for folder, target in [(APP / "res", "app.zip"), (stage / "res", "logo.zip")]:
        run(BUILD / "aapt2", "compile", "--no-crunch", "--dir", folder, "-o", stage / target)
    run(BUILD / "aapt2", "link", "-I", PLATFORM, "--manifest", APP / "AndroidManifest.xml",
        "--java", stage / "generated", "--version-name", name, "--version-code", str(code),
        "-A", stage / "assets", "-o", output, stage / "app.zip", stage / "logo.zip")


def compile_java(stage, sources, classpath=None):
    classes, dex = stage / "classes", stage / "dex"
    classes.mkdir(parents=True)
    dex.mkdir()
    boot = f"{BUILD / 'core-lambda-stubs.jar'}:{PLATFORM}"
    deps = ["-classpath", classpath] if classpath else []
    run("java", "-Xmx384m", "-m", "jdk.compiler/com.sun.tools.javac.Main",
        "-source", "8", "-target", "8", "-Xlint:-options", "-encoding", "UTF-8",
        "-bootclasspath", boot, "-g:none", "-d", classes, *deps, *sorted(sources))
    d8deps = ["--classpath", classpath] if classpath else []
    run(BUILD / "d8", "--min-api", "29", "--lib", PLATFORM, "--release",
        *d8deps, "--output", dex, *sorted(classes.rglob("*.class")))
    return dex / "classes.dex"


def package(base, output, additions):
    with ZipFile(base, "a") as z:
        for name, path in additions.items():
            item = ZipInfo(name)
            item.compress_type = ZIP_DEFLATED
            item.external_attr = (0o100755 if name.startswith("lib/") else 0o100644) << 16
            z.writestr(item, path.read_bytes(), compresslevel=9)
    run(BUILD / "zipalign", "-P", "16", "4", base, output)


def test_packages(work, out, additions, code):
    # Check the real Java classes without including host tests in either APK.
    host = work / "host-test"
    host.mkdir()
    deps = f"{work / 'classes'}:{PLATFORM}"
    run("java", "-m", "jdk.compiler/com.sun.tools.javac.Main", "-encoding", "UTF-8",
        "-cp", deps, "-d", host, ANDROID / "tests/PlatformContractTest.java")
    run("java", "-cp", f"{host}:{deps}", "org.hkustgz.connect.PlatformContractTest")
    # A lower versionCode demonstrates replacement only, not historic migration data.
    upgrade = work / "upgrade"
    upgrade.mkdir()
    resources(upgrade, upgrade / "base.apk", code - 1)
    package(upgrade / "base.apk", out / "prior.apk", additions)
    test = work / "instrumentation"
    test.mkdir()
    source = ANDROID / "tests/device"
    run(BUILD / "aapt2", "link", "-I", PLATFORM,
        "--manifest", source / "AndroidManifest.xml", "-o", test / "base.apk")
    dex = compile_java(test, source.glob("*.java"), work / "classes")
    package(test / "base.apk", out / "instrumentation.apk", {"classes.dex": dex})


def build(out, tests=False):
    out.mkdir(parents=True, exist_ok=False)
    _, code = version()
    with TemporaryDirectory() as location:
        work = Path(location)
        base = work / "resources.apk"
        resources(work, base, code)
        sources = [*(APP / "java").rglob("*.java"), *(work / "generated").rglob("*.java")]
        additions = {"classes.dex": compile_java(work, sources)}
        native = work / "native"
        run("bash", ANDROID / "native/build.sh", SDK / "ndk/28.2.13676358", native, *ABIS)
        for abi in ABIS:
            additions[f"lib/{abi}/libconnect.so"] = native / abi / "libconnect.so"
        apk = out / "hkustgzconnect-android-unsigned.apk"
        package(base, apk, additions)
        verify(apk, None)
        if tests:
            test_packages(work, out, additions, code)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="fresh output directory outside source control")
    parser.add_argument("--device-tests", action="store_true", help="also build isolated emulator fixtures")
    args = parser.parse_args()
    build(args.output.resolve(), args.device_tests)
