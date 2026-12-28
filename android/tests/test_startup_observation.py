"""Synthetic startup failures must yield bounded metadata, never device text or credentials."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import xml.etree.ElementTree as ET
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

DEVICE = Path(__file__).resolve().parent / "device"
sys.path.insert(0, str(DEVICE))
spec = importlib.util.spec_from_file_location("device_run", DEVICE / "run.py")
device_run = importlib.util.module_from_spec(spec)
spec.loader.exec_module(device_run)
import startup_observation as observation


def xml_node(*, package=device_run.APP, identifier="connection", enabled="true", extra=""):
    return ('<?xml version="1.0"?><hierarchy><node package="' + package + '" resource-id="' +
            device_run.APP + ':id/' + identifier + '" enabled="' + enabled + '" ' +
            'text="SYNTHETIC_PRIVATE_TEXT" content-desc="SYNTHETIC_PRIVATE_DESCRIPTION" ' +
            'bounds="[20,30][120,130]" ' + extra + '/></hierarchy>')


class StartupObservationIntegrationTests(unittest.TestCase):
    def test_first_start_failure_keeps_a_sanitized_receipt_and_original_assertion(self):
        calls = []

        def adb(*args, **kwargs):
            calls.append(args)
            values = {
                ("emu", "avd", "name"): "connect-qa-36\nOK",
                ("shell", "getprop", "ro.kernel.qemu"): "1",
                ("shell", "getprop", "ro.build.version.sdk"): "36",
                ("shell", "getprop", "ro.product.cpu.abi"): "x86_64",
                ("shell", "pm", "list", "packages", device_run.APP): "",
                ("shell", "am", "start", "-W", "-n", device_run.APP + "/.MainActivity"):
                    "Status: ok\nLaunchState: COLD\nActivity: private.example/PrivateName\nTotalTime: 420\nWaitTime: 510",
                ("shell", "dumpsys", "power"): "mWakefulness=Asleep\nmHalInteractiveModeEnabled=false",
                ("shell", "dumpsys", "window"): "mCurrentFocus=Window{a u0 private.example/PrivateName}",
                ("shell", "dumpsys", "activity", "activities"):
                    "mResumedActivity: ActivityRecord{a u0 org.hkustgz.connect/.MainActivity t1}",
                ("shell", "pidof", device_run.APP): "1234",
                ("shell", "wm", "size"): "Physical size: 1080x2280",
            }
            if args[0] == "install":
                return "Success"
            return values.get(args, "")

        original = RuntimeError("expected visible control connection")
        with TemporaryDirectory() as temp:
            report = Path(temp) / "report"
            with patch.object(device_run, "adb", side_effect=adb), \
                    patch.object(device_run, "wait_for", side_effect=original):
                with self.assertRaises(RuntimeError) as raised:
                    device_run.run("36", Path(temp) / "packages", report)
            self.assertIs(raised.exception, original)
            file = report / "first-start.json"
            self.assertTrue(file.is_file(), "first startup failures need a bounded diagnostic receipt")
            data = json.loads(file.read_text())
            self.assertFalse(data["passed"])
            self.assertEqual(data["failureKind"], "wait_timeout")
            self.assertEqual(data["amStart"]["status"], "ok")
            self.assertEqual(data["amStart"]["totalTimeMs"], 420)
            encoded = file.read_text()
            for private in ["private.example", "PrivateName", "ActivityRecord", "Window{"]:
                self.assertNotIn(private, encoded)
            self.assertLess(len(encoded), 16384)
            self.assertEqual(sum(args == ("shell", "input", "keyevent", "KEYCODE_WAKEUP") for args in calls), 1)
            self.assertEqual(sum(args == ("shell", "wm", "dismiss-keyguard") for args in calls), 1)
            self.assertEqual(sum(args[:3] == ("shell", "am", "start") for args in calls), 1)

    def test_existing_fresh_named_emulator_guards_run_before_observation_or_mutation(self):
        expected = ["connect-qa-36\nOK", "1", "36", "x86_64", ""]
        wrong = ["different-avd\nOK", "0", "29", "arm64-v8a", "package:" + device_run.APP]
        for index in range(len(expected)):
            with self.subTest(guard=index), TemporaryDirectory() as temp:
                values = expected[:]
                values[index] = wrong[index]
                out = Path(temp) / "out"
                with patch.object(device_run, "adb", side_effect=values) as adb:
                    with self.assertRaises(RuntimeError):
                        device_run.run("36", Path(temp), out)
                self.assertEqual(adb.call_count, index + 1)
                self.assertFalse(out.exists())

    def test_original_poll_predicate_and_outcome_classes_remain_separate(self):
        responses = [subprocess.CalledProcessError(1, ["adb"]), "NO_XML_PRIVATE_TEXT",
                     xml_node(package="private.example"), xml_node(identifier="other"),
                     xml_node(enabled="false"), xml_node()]
        position = -1
        calls = []

        def adb(*args, **kwargs):
            nonlocal position
            calls.append(args)
            if args[:3] == ("shell", "uiautomator", "dump"):
                position += 1
                if isinstance(responses[position], Exception):
                    raise responses[position]
            if args[:2] == ("exec-out", "cat"):
                return responses[position]
            return ""

        with TemporaryDirectory() as temp:
            observer = observation.StartupObservation(Path(temp), "36", adb)
            with patch.object(device_run, "adb", side_effect=adb), patch.object(device_run.time, "sleep"):
                node = device_run.wait_for("connection", observation=observer)
                observer.finish()
            self.assertEqual(node.get("text"), "SYNTHETIC_PRIVATE_TEXT", "the existing node return is unchanged")
            wait = observer.data["wait"]
            self.assertEqual(wait["pollCount"], 6)
            for outcome in ("command_failed", "no_xml", "valid_no_target", "target_without_control",
                            "control_disabled", "control_enabled"):
                self.assertEqual(wait["outcomes"][outcome], 1)
            self.assertIsNone(wait["lastHierarchy"]["visibleToUser"], "missing visibility is unknown")
            self.assertTrue(wait["lastHierarchy"]["boundsNonEmpty"])
            self.assertEqual(sum(args[:3] == ("shell", "rm", "-f") for args in calls), 6)
            report = (Path(temp) / "first-start.json").read_text()
            for private in ("SYNTHETIC_PRIVATE", "private.example", "NO_XML", "<node", "content-desc"):
                self.assertNotIn(private, report)

    def test_power_observation_consumes_the_original_25_second_poll_admission_budget(self):
        clock = [0.0]
        polls = []

        def adb(*args, **kwargs):
            if args == ("shell", "dumpsys", "power"):
                self.assertLessEqual(kwargs["timeout"], 1)
                clock[0] += 0.5
                return "mWakefulness=Asleep"
            if args[:3] == ("shell", "uiautomator", "dump"):
                polls.append(clock[0])
            if args[:2] == ("exec-out", "cat"):
                return xml_node(package="com.android.launcher3")
            return ""

        with TemporaryDirectory() as temp, \
                patch.object(device_run.time, "monotonic", side_effect=lambda: clock[0]), \
                patch.object(device_run.time, "sleep", side_effect=lambda value: clock.__setitem__(0, clock[0] + value)), \
                patch.object(device_run, "adb", side_effect=adb):
            observer = observation.StartupObservation(Path(temp), "36", adb)
            with self.assertRaisesRegex(RuntimeError, "expected visible control connection"):
                device_run.wait_for("connection", observation=observer)
            self.assertEqual(observer.data["wait"]["budgetMs"], 25000)
            self.assertGreaterEqual(clock[0], 25)
            self.assertLess(clock[0], 25.3)
            self.assertEqual(polls[0], 0.5)
            self.assertTrue(all(value < 25 for value in polls))

    def test_malformed_xml_still_raises_and_is_never_saved(self):
        def adb(*args, **kwargs):
            return '<?xml version="1.0"?><hierarchy><bad></hierarchy>' if args[:2] == ("exec-out", "cat") else ""
        with TemporaryDirectory() as temp, patch.object(device_run, "adb", side_effect=adb):
            observer = observation.StartupObservation(Path(temp), "36", adb)
            with self.assertRaises(ET.ParseError) as error:
                device_run.wait_for("connection", observation=observer)
            observer.finish(error.exception)
            self.assertEqual(observer.data["failureKind"], "invalid_xml")
            self.assertEqual(observer.data["wait"]["outcomes"]["invalid_xml"], 1)
            self.assertNotIn("<bad>", (Path(temp) / "first-start.json").read_text())


class ProjectionTests(unittest.TestCase):
    def test_missing_conflicting_and_unsupported_power_fields_remain_unknown(self):
        self.assertEqual(observation.power_projection(""), {"wakefulness": "unknown", "halInteractive": None})
        self.assertEqual(observation.power_projection("mWakefulness=Awake\nmWakefulness=Asleep")["wakefulness"], "unknown")
        self.assertIsNone(observation.power_projection("mHalInteractiveModeEnabled=private-value")["halInteractive"])
        self.assertEqual(observation.power_projection("mWakefulness=Dozing\nmHalInteractiveModeEnabled=false"),
                         {"wakefulness": "Dozing", "halInteractive": False})

    def test_keyguard_fields_are_scoped_to_the_delegate_and_never_guess_from_other_showing_flags(self):
        self.assertEqual(observation.keyguard_projection("  unrelated:\n    showing=true\n"), "unknown")
        self.assertEqual(observation.keyguard_projection("  KeyguardServiceDelegate\n    showing=false\n    secure=true\n  other\n    showing=true\n"), "hidden")
        self.assertEqual(observation.keyguard_projection("  KeyguardServiceDelegate\n    showing=true\n  KeyguardServiceDelegate\n    showing=false\n"), "unknown")

    def test_component_categories_never_return_arbitrary_package_or_activity_names(self):
        for value, expected in [(device_run.APP, "target"), (device_run.APP + ".fake", "other"),
                                ("com.android.launcher3", "launcher"), ("com.android.systemui", "system"),
                                ("private.example", "other")]:
            raw = "mCurrentFocus=Window{a u0 " + value + "/PrivateActivity}"
            self.assertEqual(observation.activity_projection(raw, ("mCurrentFocus",)), expected)
        self.assertEqual(observation.activity_projection("mCurrentFocus=null", ("mCurrentFocus",)), "none")
        self.assertEqual(observation.activity_projection("mCurrentFocus=PRIVATE_TITLE", ("mCurrentFocus",)), "unknown")

    def test_am_start_projection_uses_only_fixed_enums_and_numeric_durations(self):
        raw = "Status: PRIVATE\nLaunchState: PRIVATE\nActivity: private.example/Private\nTotalTime: PRIVATE\nWaitTime: 23"
        self.assertEqual(observation.start_projection(raw),
                         {"status": "unknown", "launchState": "unknown", "totalTimeMs": None, "waitTimeMs": 23})

    def test_bounds_visibility_and_disabled_state_are_metadata_not_new_pass_conditions(self):
        with TemporaryDirectory() as temp:
            observer = observation.StartupObservation(Path(temp), "36", lambda *a, **k: "")
            raw = xml_node(enabled="false", extra='visible-to-user="false"').replace("[20,30][120,130]", "[-20,-30][0,0]")
            observer.hierarchy(ET.fromstring(raw))
            item = observer.data["wait"]["lastHierarchy"]
            self.assertEqual([item["enabled"], item["visibleToUser"], item["boundsNonEmpty"]], [False, False, True])
            self.assertEqual(observer.data["wait"]["lastOutcome"], "control_disabled")
            self.assertIsNone(item["boundsIntersectDisplay"])

    def test_failure_sampling_is_bounded_and_does_not_log_timeout_or_command_output(self):
        clock = [0.0]
        calls = []
        def adb(*args, **kwargs):
            calls.append((args, kwargs["timeout"]))
            clock[0] += kwargs["timeout"]
            raise subprocess.TimeoutExpired(["adb", "SYNTHETIC_PRIVATE_COMMAND"], kwargs["timeout"],
                                            output=b"SYNTHETIC_PRIVATE_OUTPUT")
        with TemporaryDirectory() as temp, patch.object(observation.time, "monotonic", side_effect=lambda: clock[0]):
            observer = observation.StartupObservation(Path(temp), "36", adb)
            observer.finish(RuntimeError("expected visible control connection"))
            self.assertEqual(clock[0], 6)
            self.assertEqual(len(calls), 6)
            self.assertTrue(all(0 < timeout <= 1 for _, timeout in calls))
            phase = observer.data["phases"][-1]
            self.assertEqual(set(phase["commands"].values()), {"timeout"})
            self.assertEqual(phase["targetProcess"], "unknown")
            self.assertNotIn("SYNTHETIC_PRIVATE", (Path(temp) / "first-start.json").read_text())

    def test_large_diagnostic_output_is_discarded_and_not_truncated_into_a_false_state(self):
        with TemporaryDirectory() as temp:
            observer = observation.StartupObservation(Path(temp), "36", lambda *a, **k: "mWakefulness=Awake\n" + "x" * observation.MAX_RAW)
            observer.phase("prior_installed", power=True)
            phase = observer.data["phases"][-1]
            self.assertEqual(phase["commands"]["power"], "output_limit")
            self.assertEqual(phase["power"]["wakefulness"], "unknown")
            self.assertLess((Path(temp) / "first-start.json").stat().st_size, 16384)

    def test_pidof_absent_is_distinct_from_an_adb_failure(self):
        for stderr, expected in [(b"", "absent"), (b"SYNTHETIC_PRIVATE_ERROR", "unknown")]:
            with self.subTest(expected=expected), TemporaryDirectory() as temp:
                def adb(*args, **kwargs):
                    if args == ("shell", "pidof", device_run.APP):
                        raise subprocess.CalledProcessError(1, ["adb"], output=b"", stderr=stderr)
                    return ""
                observer = observation.StartupObservation(Path(temp), "36", adb)
                observer.finish(RuntimeError("expected visible control connection"))
                self.assertEqual(observer.data["phases"][-1]["targetProcess"], expected)
                self.assertNotIn("SYNTHETIC_PRIVATE_ERROR", (Path(temp) / "first-start.json").read_text())


if __name__ == "__main__":
    unittest.main()
