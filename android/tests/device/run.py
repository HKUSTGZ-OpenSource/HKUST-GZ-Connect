"""Interact only with the freshly created named emulator. No live service credentials."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import time
import xml.etree.ElementTree as ET
from startup_observation import StartupObservation
from instrumentation_result import summarize

APP = "org.hkustgz.connect"
TEST = APP + ".tests"


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def adb(*args, binary=False, timeout=45):
    data = subprocess.run(["adb", "-s", SERIAL, *map(str, args)],
                          capture_output=True, check=True, timeout=timeout)
    return data.stdout if binary else data.stdout.decode("utf-8", "replace").strip()


def shell(*args):
    return adb("shell", *args)


def instrumentation(out, api, case, timeout):
    arguments = () if case == "full" else ("-e", "case", case)
    command_failure = None
    try:
        output = adb("shell", "am", "instrument", "-w", "-r", *arguments,
                     TEST + "/" + APP + ".ConnectDeviceTest", timeout=timeout)
    except (subprocess.TimeoutExpired, subprocess.CalledProcessError) as failed:
        partial = failed.stdout or b""
        output = partial.decode("utf-8", "replace") if isinstance(partial, bytes) else partial
        command_failure = "timeout" if isinstance(failed, subprocess.TimeoutExpired) else "command-failed"
    receipt = summarize(output, case)
    receipt["api"] = int(api)
    if command_failure:
        receipt["outcome"] = command_failure
    # No raw output, exception message, account field or logcat enters the artifact.
    (out / (case + ".json")).write_text(json.dumps(receipt, indent=2) + "\n")
    require(receipt["outcome"] == "passed", "device check did not pass: " + case + " "
            + receipt["outcome"] + " at " + receipt["stage"]
            + (" " + receipt["failure"] if receipt["failure"] else ""))
    return output


def start(observation=None):
    if observation:
        observation.phase("am_start_requested")
    result = shell("am", "start", "-W", "-n", APP + "/.MainActivity")
    if observation:
        observation.am_start(result)
    require("Status: ok" in result, "main activity did not start")
    wait_for("connection", observation=observation)
    total = re.search(r"TotalTime: (\d+)", result)
    return int(total[1]) if total else None


def wait_for(identifier, *, system=False, text=None, timeout=25, observation=None):
    # XML stays transient. Retain only public catalog and guide screenshots.
    deadline = time.monotonic() + timeout
    if observation:
        observation.begin_wait(deadline)
    while time.monotonic() < deadline:
        if observation:
            observation.poll()
        path = "/data/local/tmp/connect-qa-window.xml"
        try:
            # Activity transitions briefly leave no active accessibility root.
            shell("uiautomator", "dump", path)
            raw = adb("exec-out", "cat", path)
        except subprocess.CalledProcessError:
            if observation:
                observation.outcome("command_failed")
            time.sleep(0.3)
            continue
        finally:
            shell("rm", "-f", path)
        start_at, end = raw.find("<?xml"), raw.find("</hierarchy>")
        if start_at >= 0 and end > start_at:
            try:
                tree = ET.fromstring(raw[start_at:end+len("</hierarchy>")])
            except ET.ParseError:
                if observation:
                    observation.outcome("invalid_xml")
                raise
            if observation:
                observation.hierarchy(tree)
            for item in tree.iter("node"):
                package = item.get("package", "")
                if package != ("com.android.vpndialogs" if system else APP):
                    continue
                expected = identifier if ":" in identifier else APP + ":id/" + identifier
                if (item.get("resource-id") == expected and item.get("enabled") == "true"
                        and (text is None or item.get("text") == text)):
                    return item
        elif observation:
            observation.outcome("no_xml")
        time.sleep(0.3)
    raise RuntimeError("expected visible control " + identifier + (" in Android VPN dialog" if system else ""))


def tap(node):
    x, y, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds")))
    require(x2 > x and y2 > y, "empty touch target")
    shell("input", "tap", (x+x2)//2, (y+y2)//2)


def consent(allow):
    tap(wait_for("connection"))
    tap(wait_for("android:id/button1"))
    if allow:
        positive = wait_for("android:id/button1", system=True)
        # Android deliberately ignores very early consent touches.
        time.sleep(1)
        tap(positive)
        wait_for("account")
        tap(wait_for("android:id/button1"))
        wait_for("input_error")
        tap(wait_for("android:id/button2"))
    else:
        # AOSP ConfirmDialog ignores Back. Use the actual VPN Cancel action.
        tap(wait_for("android:id/button2", system=True))
    wait_for("connection")
    require(wait_for("phase").get("text") == "Not connected", "unexpected connection after consent")


def capture(out, label):
    screenshot = adb("exec-out", "screencap", "-p", binary=True)
    require(screenshot.startswith(b"\x89PNG\r\n\x1a\n"), "screenshot unavailable")
    (out / (label + ".png")).write_bytes(screenshot)


def guide(out, label):
    tap(wait_for("help"))
    wait_for("guide_copy")
    wait_for("guide_save")
    close = wait_for("guide_close")
    capture(out, label)
    tap(close)
    wait_for("connection")


def layout(out, label, size, scale, expected):
    shell("am", "force-stop", APP)
    shell("wm", "density", 320)
    shell("wm", "size", size)
    shell("settings", "put", "system", "font_scale", scale)
    elapsed = start()
    headline = wait_for("phase")
    require(headline.get("text") == expected, "wrong locale or unexpected connection")
    action = wait_for("connection")
    l, t, r, b = map(int, re.findall(r"\d+", action.get("bounds")))
    width, height = map(int, size.split("x"))
    require(0 <= l < r <= width and 0 <= t < b <= height and b-t >= 96,
            "primary action is clipped or smaller than 48 dp")
    if label == "compact-en":
        # At 320 dp with 1.5x fonts, a split title was over 180 px on Android 10.
        _, top, _, bottom = map(int, re.findall(r"\d+", headline.get("bounds")))
        require(bottom - top <= 132, "compact status is split across lines")
    capture(out, label)
    return elapsed


def run(api, packages, out):
    require(adb("emu", "avd", "name").splitlines()[0] == "connect-qa-" + api,
            "wrong emulator name")
    require(shell("getprop", "ro.kernel.qemu") == "1", "reserved for emulator only")
    require(shell("getprop", "ro.build.version.sdk") == api, "unexpected API")
    require(shell("getprop", "ro.product.cpu.abi") == "x86_64", "unexpected architecture")
    require(not shell("pm", "list", "packages", APP), "expected a clean emulator")
    out.mkdir(parents=True, exist_ok=False)
    for key in ["window_animation_scale", "transition_animation_scale", "animator_duration_scale"]:
        shell("settings", "put", "global", key, "0")
    shell("input", "keyevent", "KEYCODE_WAKEUP")
    shell("wm", "dismiss-keyguard")
    observation = StartupObservation(out, api, adb)
    try:
        observation.phase("after_wake_before_install", power=True)
        observation.phase("prior_install_requested")
        require("Success" in adb("install", packages / "prior.apk"), "baseline install failed")
        observation.phase("prior_installed", power=True)
        start(observation)
    except Exception as error:
        try:
            observation.finish(error)
        except (OSError, ValueError, RuntimeError):
            print("First-start diagnostic receipt unavailable; preserving original failure")
        raise
    observation.finish()
    before = shell("dumpsys", "package", APP)
    require("Success" in adb("install", "-r", packages / "app.apk"), "update failed")
    after = shell("dumpsys", "package", APP)
    version = lambda text: int(re.search(r"versionCode=(\d+)", text)[1])
    require(version(after) == version(before) + 1, "version code did not advance")
    require("Success" in adb("install", "-t", packages / "instrumentation.apk"), "test install failed")
    timings = {}
    timings["short-en"] = layout(out, "short-en", "824x864", "1.0", "Not connected")
    timings["compact-en"] = layout(out, "compact-en", "640x1520", "1.5", "Not connected")
    guide(out, "guide-compact-en")
    # Search via Android's input path. Use only the bundled public hostname.
    tap(wait_for("search"))
    shell("input", "text", "hpc2login")
    wait_for("search", text="hpc2login")
    timings["phone-en"] = layout(out, "phone-en", "824x1830", "1.0", "Not connected")
    consent(False)
    consent(True)
    shell("am", "force-stop", APP)
    # The callback policy needs a real Network identity but performs no network I/O.
    # Finish its separate instrumented process before disabling radios for all auth cases.
    instrumentation(out, api, "underlay", timeout=30)
    shell("am", "force-stop", APP)
    # No authentication attempt can leave the isolated test environment.
    shell("svc", "wifi", "disable")
    shell("svc", "data", "disable")
    # Preserve initialization evidence even if a later UI assertion fails.
    instrumentation(out, api, "engine-startup", timeout=45)
    shell("am", "force-stop", APP)
    instrumentation(out, api, "engine-upgrade", timeout=45)
    shell("am", "force-stop", APP)
    instrumentation(out, api, "engine-ledger-loss", timeout=45)
    shell("am", "force-stop", APP)
    result = instrumentation(out, api, "full", timeout=90)
    observed = re.search(r"guide_backdrop=(opaque-fallback|blur-requested)", result)
    require(observed and (api != "29" or observed[1] == "opaque-fallback"),
            "unexpected guide backdrop behavior")
    if int(api) >= 33:
        shell("cmd", "locale", "set-app-locales", APP, "--user", "0", "--locales", "zh-CN")
        timings["phone-zh"] = layout(out, "phone-zh", "824x1830", "1.0", "未连接")
        guide(out, "guide-zh")
        timings["wide-zh"] = layout(out, "wide-zh", "1600x1800", "1.0", "未连接")
    else:
        timings["wide-en"] = layout(out, "wide-en", "1600x1800", "1.0", "Not connected")
    shell("am", "force-stop", APP)
    require("Success" in adb("uninstall", TEST), "test uninstall failed")
    require("Success" in adb("uninstall", APP), "app uninstall failed")
    require(not shell("pm", "list", "packages", APP), "app remains installed")
    report = {"api": int(api), "abi": "x86_64", "versionCode": version(after),
              "am_start_total_ms": timings, "guide_backdrop": observed[1],
              "passed": ["disabled motion", "guide backdrop parameters", "short viewport", "compact status", "keyboard search", "catalog edge rows",
                         "network callback lifecycle", "catalog and guide recreation", "update preferences and deferred reminder",
                         "guide display", "guide clipboard", "Markdown content URI export",
                         "fresh install", "lower-code replacement", "launcher", "catalog", "search",
                         "VPN permission decline and grant", "blank input", "packaged HELLO/STOP",
                         "packaged offline startup", "nonempty login form submission",
                         "legacy empty-lock recovery and reopen", "committed ledger loss rejected",
                         "invalid native login", "startup disconnect", "startup onRevoke callback",
                         "force-stop and relaunch", "uninstall"],
              "not_tested": ["authenticated VPN", "real system revocation of active TUN",
                             "campus or internet connectivity", "physical device"]}
    (out / "device.json").write_text(json.dumps(report, indent=2) + "\n")
    print(json.dumps(report))


if __name__ == "__main__":
    args = argparse.ArgumentParser()
    args.add_argument("api", choices=["29", "36"])
    args.add_argument("packages", type=Path)
    args.add_argument("report", type=Path)
    args.add_argument("serial", choices=["emulator-5554", "emulator-5556"])
    values = args.parse_args()
    SERIAL = values.serial
    run(values.api, values.packages, values.report)
