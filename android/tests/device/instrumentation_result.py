"""Keep only fixed test stages and typed outcomes from instrumentation stdout."""
import re

STAGES = frozenset({
    "start", "network callback lifecycle", "packaged engine offline startup",
    "offline update metadata", "cold start", "disabled motion", "catalog edge rows",
    "catalog", "catalog and public guide recreation", "update preferences and deferred reminder",
    "packaged Markdown display clipboard and document export", "packaged engine HELLO and STOP",
    "packaged engine rejects empty login", "nonempty login form submission",
    "stop before authentication", "revocation callback before authentication",
})
CASES = frozenset({"underlay", "engine-startup", "full"})
FAILURES = frozenset({
    "AssertionError", "IOException", "JSONException", "IllegalArgumentException",
    "IllegalStateException", "NullPointerException", "SecurityException", "RuntimeException",
    "ExecutionException", "TimeoutException", "InterruptedException", "ClassCastException",
    "UnsupportedOperationException", "ActivityNotFoundException", "OutOfMemoryError",
    "NoSuchMethodError", "NoClassDefFoundError",
})


def summarize(output, expected_case):
    if expected_case not in CASES:
        raise ValueError("unknown instrumentation case")
    result = {"case": expected_case, "outcome": "no-result", "stage": "start",
              "failure": None, "instrumentation_code": None, "process_crashed": False}
    if len(output) > 32768:
        result["outcome"] = "invalid-output"
        return result
    passed, reported_case = False, None
    for line in output.splitlines():
        if line.startswith("INSTRUMENTATION_STATUS: connect_stage="):
            stage = line.partition("=")[2]
            if stage in STAGES:
                result["stage"] = stage
        elif line.startswith("INSTRUMENTATION_RESULT: connect_case="):
            case = line.partition("=")[2]
            if case in CASES:
                reported_case = case
        elif line == "INSTRUMENTATION_RESULT: connect_result=PASS":
            passed = True
        elif line == "INSTRUMENTATION_RESULT: shortMsg=Process crashed.":
            result["process_crashed"] = True
        elif line.startswith("INSTRUMENTATION_RESULT: connect_result=FAIL"):
            # Unknown failure text stays private but must still prevent a pass.
            result.update(outcome="failed", failure="OtherFailure")
            failed = re.fullmatch(r"INSTRUMENTATION_RESULT: connect_result=FAIL (.+) ([A-Za-z][A-Za-z0-9]{0,63})", line)
            if failed:
                if failed[1] in STAGES:
                    result["stage"] = failed[1]
                if failed[2] in FAILURES:
                    result["failure"] = failed[2]
        else:
            code = re.fullmatch(r"INSTRUMENTATION_CODE: (-?\d{1,4})", line)
            if code:
                result["instrumentation_code"] = int(code[1])
    if result["outcome"] != "failed" and passed:
        result["outcome"] = ("passed" if reported_case == expected_case
                             and result["instrumentation_code"] == -1
                             and not result["process_crashed"] else "invalid-result")
    return result
