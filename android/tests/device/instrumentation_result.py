"""Keep only fixed test stages and typed outcomes from instrumentation stdout."""
import re

ENGINE_TERMINALS = ("NONE", "INVALID_INPUT", "AUTH_REJECTED", "AUTH_UNKNOWN",
                    "AUTH_UNSUPPORTED", "GATEWAY", "TUNNEL", "ENGINE")
ENGINE_STEPS = ("preflight", "launch", "hello", "login", "auth", "stop", "stop pipe closed",
                "closed", "closed before auth", "eof", "exit", "exit 0", "exit 1", "exit other",
                "retire child", "retire reader", "complete")
ENGINE_PREFIXES = ("engine attempt 1", "engine attempt 2", "legacy attempt 1", "legacy attempt 2",
                   "missing ledger attempt 1", "missing ledger attempt 2")
ENGINE_STAGES = {
    prefix + " " + step for prefix in ENGINE_PREFIXES for step in ENGINE_STEPS
}
ENGINE_STAGES.update(
    prefix + " " + phase + " " + terminal + " cleanup" + flag
    for prefix in ENGINE_PREFIXES for phase in ("closed", "closed before auth")
    for terminal in ENGINE_TERMINALS for flag in ("", " 0", " 1", " invalid")
)
STAGES = frozenset({
    "start", "network callback lifecycle", "packaged engine offline startup",
    "offline update metadata", "cold start", "disabled motion", "catalog edge rows",
    "catalog", "catalog and public guide recreation", "update preferences and deferred reminder",
    "packaged Markdown display clipboard and document export", "packaged engine HELLO and STOP",
    "packaged engine rejects empty login", "nonempty login form submission",
    "stop before authentication", "revocation callback before authentication",
    "packaged engine legacy recovery", "packaged engine missing ledger rejection",
    "legacy fixture setup", "legacy verify recovery", "legacy verify reopen",
    "legacy fixture cleanup", "legacy complete", "missing ledger fixture setup",
    "missing ledger remove fixture ledger", "missing ledger verify rejection",
    "missing ledger fixture cleanup", "missing ledger complete",
} | ENGINE_STAGES)
CASES = frozenset({"underlay", "engine-startup", "engine-upgrade", "engine-ledger-loss", "full"})
FAILURES = frozenset({
    "AssertionError", "IOException", "EOFException", "JSONException", "IllegalArgumentException",
    "IllegalStateException", "NullPointerException", "SecurityException", "RuntimeException",
    "ExecutionException", "TimeoutException", "InterruptedException", "ClassCastException",
    "UnsupportedOperationException", "ActivityNotFoundException", "OutOfMemoryError",
    "NoSuchMethodError", "NoClassDefFoundError",
    "ErrnoException", "NoSuchFileException", "FileAlreadyExistsException",
    "AccessDeniedException", "DirectoryNotEmptyException",
})


def summarize(output, expected_case):
    if expected_case not in CASES:
        raise ValueError("unknown instrumentation case")
    result = {"case": expected_case, "outcome": "no-result", "stage": "start",
              "failure": None, "instrumentation_code": None, "process_crashed": False,
              "checkpoints": []}
    if len(output) > 32768:
        result["outcome"] = "invalid-output"
        return result
    passed, reported_case = False, None

    def record(stage):
        if stage in STAGES:
            result["stage"] = stage
            checkpoints = result["checkpoints"]
            if len(checkpoints) < 32 and (not checkpoints or checkpoints[-1] != stage):
                checkpoints.append(stage)

    for line in output.splitlines():
        if line.startswith("INSTRUMENTATION_STATUS: connect_stage="):
            record(line.partition("=")[2])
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
                record(failed[1])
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
