"""Bounded first-start metadata for the already-validated fresh named emulator.

Only enums, booleans, counts and durations leave this module. Dumpsys output and
accessibility text stay transient; unknown/ambiguous formats remain unknown.
"""
import json
import re
import subprocess
import time
import xml.etree.ElementTree as ET

APP = "org.hkustgz.connect"
MAX_RAW = 512 * 1024
OUTCOMES = ("command_failed", "no_xml", "invalid_xml", "valid_no_target",
            "target_without_control", "control_disabled", "control_enabled", "unknown")


def unique(values, allowed, default="unknown"):
    values = set(values)
    return next(iter(values)) if len(values) == 1 and values <= set(allowed) else default


def boolean(value):
    return {"true": True, "false": False}.get(value)


def power_projection(raw):
    return {
        "wakefulness": unique(re.findall(r"(?m)^\s*mWakefulness=(\w+)\s*$", raw),
                              ("Awake", "Asleep", "Dreaming", "Dozing")),
        "halInteractive": boolean(unique(re.findall(
            r"(?m)^\s*mHalInteractiveModeEnabled=(\w+)\s*$", raw), ("true", "false"))),
    }


def component_class(value):
    if value.strip() == "null":
        return "none"
    names = re.findall(r"(?:^|\s)([A-Za-z0-9_.]{1,180})/[A-Za-z0-9_.$]{1,200}(?=\s|\}|$)", value)
    if len(names) != 1:
        return "unknown"
    if names[0] == APP:
        return "target"
    if names[0] in ("com.android.launcher3", "com.google.android.apps.nexuslauncher"):
        return "launcher"
    if names[0] in ("android", "com.android.systemui", "com.android.permissioncontroller",
                    "com.android.packageinstaller", "com.android.vpndialogs"):
        return "system"
    return "other"


def activity_projection(raw, labels):
    matches = re.findall(r"(?m)^\s*(?:" + "|".join(map(re.escape, labels)) + r")\s*[=:]\s*(.*)$", raw)
    return unique((component_class(value) for value in matches),
                  ("target", "launcher", "system", "other", "none"))


def keyguard_projection(raw):
    showing = []
    for block in re.finditer(r"(?m)^(?P<indent>[ \t]*)KeyguardServiceDelegate[ \t]*$", raw):
        for line in raw[block.end():].splitlines()[:32]:
            if not line.strip():
                continue
            if len(line) - len(line.lstrip()) <= len(block["indent"]):
                break
            match = re.fullmatch(r"\s*showing=(true|false)\s*", line)
            if match:
                showing.append(match[1])
    value = unique(showing, ("true", "false"))
    return {"true": "showing", "false": "hidden"}.get(value, "unknown")


def start_projection(raw):
    result = {
        "status": unique(re.findall(r"(?m)^Status: (\w+)\s*$", raw), ("ok", "error", "timeout")),
        "launchState": unique(re.findall(r"(?m)^LaunchState: (\w+)\s*$", raw), ("COLD", "WARM", "HOT")),
    }
    for key, label in (("totalTimeMs", "TotalTime"), ("waitTimeMs", "WaitTime")):
        values = re.findall(r"(?m)^" + label + r": ([0-9]{1,6})\s*$", raw)
        result[key] = int(values[0]) if len(values) == 1 else None
    return result


def failure_kind(error):
    if isinstance(error, subprocess.TimeoutExpired):
        return "adb_timeout"
    if isinstance(error, subprocess.CalledProcessError):
        return "adb_command_failed"
    if isinstance(error, ET.ParseError):
        return "invalid_xml"
    if isinstance(error, RuntimeError) and str(error) == "expected visible control connection":
        return "wait_timeout"
    return "assertion_or_other"


class StartupObservation:
    def __init__(self, out, api, adb):
        self.out, self.adb = out, adb
        self.started = time.monotonic()
        self.wait_started = None
        self.bounds = None
        self.data = {
            "schemaVersion": 1, "api": int(api), "scenario": "prior-apk-first-start",
            "passed": False, "failureKind": None, "phases": [], "amStart": None,
            "wait": {"budgetMs": 25000, "budgetKind": "poll-admission",
                     "pollCount": 0, "outcomes": dict.fromkeys(OUTCOMES, 0),
                     "lastOutcome": "unknown", "lastHierarchy": None, "elapsedMs": None},
            "diagnosticLimits": {"commandMs": 1000, "failureSampleMs": 6000,
                                 "rawInputBytes": MAX_RAW, "reportBytes": 16384},
        }

    def elapsed(self, since=None):
        return round((time.monotonic() - (self.started if since is None else since)) * 1000)

    def save(self):
        value = json.dumps(self.data, indent=2) + "\n"
        if len(value.encode()) > 16384:
            raise RuntimeError("startup diagnostic receipt exceeded its bound")
        pending = self.out / "first-start.json.tmp"
        pending.write_text(value)
        pending.replace(self.out / "first-start.json")

    def query(self, args, deadline):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            return "", "not_attempted"
        try:
            value = self.adb("shell", *args, timeout=min(1.0, remaining))
            if not isinstance(value, str) or len(value.encode()) > MAX_RAW:
                return "", "output_limit"
            return value, "ok"
        except subprocess.TimeoutExpired:
            return "", "timeout"
        except subprocess.CalledProcessError as error:
            if args == ("pidof", APP) and error.returncode == 1 and not error.stdout and not error.stderr:
                return "", "absent"
            return "", "failed"
        except (OSError, ValueError):
            return "", "failed"

    def phase(self, name, *, power=False, full=False, deadline=None):
        if name not in ("after_wake_before_install", "prior_install_requested", "prior_installed",
                        "am_start_requested", "after_am_start", "first_start_failed", "first_start_passed"):
            raise ValueError("unknown startup observation phase")
        sample = {"phase": name, "elapsedMs": self.elapsed()}
        started = time.monotonic()
        limit = min(deadline, started + 1) if deadline is not None else started + (6 if full else 1)
        commands = {}
        if power or full:
            raw, commands["power"] = self.query(("dumpsys", "power"), limit)
            sample["power"] = power_projection(raw)
        if full:
            raw, commands["display"] = self.query(("dumpsys", "display"), limit)
            # DisplayPowerState prints the requested screen state, not physical-panel proof.
            sample["displayRequestedState"] = unique(re.findall(r"(?m)^\s*mScreenState=(\w+)\s*$", raw),
                ("ON", "OFF", "DOZE", "DOZE_SUSPEND", "ON_SUSPEND"))
            raw, commands["window"] = self.query(("dumpsys", "window"), limit)
            sample["keyguard"] = keyguard_projection(raw)
            sample["focusedWindow"] = activity_projection(raw, ("mCurrentFocus",))
            sample["focusedApp"] = activity_projection(raw, ("mFocusedApp",))
            raw, commands["activity"] = self.query(("dumpsys", "activity", "activities"), limit)
            sample["resumedActivity"] = activity_projection(raw, ("mResumedActivity", "topResumedActivity", "ResumedActivity"))
            raw, commands["process"] = self.query(("pidof", APP), limit)
            sample["targetProcess"] = ("alive" if re.fullmatch(r"[1-9][0-9]*(?:\s+[1-9][0-9]*){0,15}", raw)
                                       else "absent" if commands["process"] == "absent" or
                                       (commands["process"] == "ok" and not raw) else "unknown")
            raw, commands["size"] = self.query(("wm", "size"), limit)
            sizes = re.findall(r"(?m)^(Physical|Override) size: ([0-9]{1,5})x([0-9]{1,5})\s*$", raw)
            current = [size for size in sizes if size[0] == "Override"] or sizes
            hierarchy = self.data["wait"]["lastHierarchy"]
            if self.bounds and hierarchy and len(current) == 1:
                width, height = map(int, current[0][1:])
                if 0 < width <= 16384 and 0 < height <= 16384:
                    left, top, right, bottom = self.bounds
                    hierarchy["boundsIntersectDisplay"] = max(left, 0) < min(right, width) and max(top, 0) < min(bottom, height)
        sample["commands"] = commands
        sample["sampleDurationMs"] = self.elapsed(started)
        self.data["phases"].append(sample)
        self.save()

    def am_start(self, raw):
        self.data["amStart"] = start_projection(raw)
        self.save()

    def begin_wait(self, deadline):
        self.wait_started = time.monotonic()
        self.phase("after_am_start", power=True, deadline=deadline)

    def poll(self):
        self.data["wait"]["pollCount"] += 1

    def outcome(self, value):
        self.data["wait"]["outcomes"][value] += 1
        self.data["wait"]["lastOutcome"] = value

    def hierarchy(self, tree):
        nodes = list(tree.iter("node"))
        if len(nodes) > 4096:
            self.outcome("unknown")
            return
        owned = [node for node in nodes if node.get("package") == APP]
        controls = [node for node in owned if node.get("resource-id") == APP + ":id/connection"]
        result = {"elapsedMs": self.elapsed(), "targetPresent": bool(owned), "controlPresent": bool(controls),
                  "enabled": None, "visibleToUser": None, "boundsNonEmpty": None, "boundsIntersectDisplay": None}
        self.bounds = None
        if len(controls) == 1:
            node = controls[0]
            result.update(enabled=boolean(node.get("enabled")), visibleToUser=boolean(node.get("visible-to-user")))
            bounds = re.fullmatch(r"\[(-?[0-9]{1,5}),(-?[0-9]{1,5})\]\[(-?[0-9]{1,5}),(-?[0-9]{1,5})\]", node.get("bounds", ""))
            if bounds:
                self.bounds = tuple(map(int, bounds.groups()))
                left, top, right, bottom = self.bounds
                result["boundsNonEmpty"] = right > left and bottom > top
        self.data["wait"]["lastHierarchy"] = result
        self.outcome("valid_no_target" if not owned else "target_without_control" if not controls else
                     "control_enabled" if any(node.get("enabled") == "true" for node in controls) else
                     "control_disabled" if all(node.get("enabled") == "false" for node in controls) else "unknown")

    def finish(self, error=None):
        if self.wait_started is not None:
            self.data["wait"]["elapsedMs"] = self.elapsed(self.wait_started)
        self.data["passed"] = error is None
        self.data["failureKind"] = failure_kind(error) if error else None
        if error:
            self.data["failedAfterPhase"] = self.data["phases"][-1]["phase"] if self.data["phases"] else "unknown"
        self.phase("first_start_failed" if error else "first_start_passed", full=error is not None)
