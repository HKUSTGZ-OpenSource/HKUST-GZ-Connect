"""The retained device receipt must never contain arbitrary instrumentation output."""
import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).parent / "device"))
from instrumentation_result import summarize


class InstrumentationResultTests(unittest.TestCase):
    def test_pass_requires_matching_case_and_success_exit(self):
        output = ("INSTRUMENTATION_RESULT: connect_case=engine-startup\n"
                  "INSTRUMENTATION_RESULT: connect_result=PASS\nINSTRUMENTATION_CODE: -1\n")
        self.assertEqual(summarize(output, "engine-startup")["outcome"], "passed")
        self.assertEqual(summarize(output, "full")["outcome"], "invalid-result")
        self.assertEqual(summarize(output.replace("CODE: -1", "CODE: 0"), "engine-startup")["outcome"], "invalid-result")

    def test_typed_assertion_keeps_only_its_fixed_stage_and_class(self):
        output = ("account=must-not-survive\npassword=must-not-survive\n"
                  "INSTRUMENTATION_RESULT: connect_result=FAIL update preferences and deferred reminder AssertionError\n"
                  "INSTRUMENTATION_CODE: 0\n")
        result = summarize(output, "full")
        self.assertEqual(result["outcome"], "failed")
        self.assertEqual(result["stage"], "update preferences and deferred reminder")
        self.assertEqual(result["failure"], "AssertionError")
        self.assertNotIn("must-not-survive", json.dumps(result))

    def test_crash_without_result_keeps_last_fixed_checkpoint(self):
        output = ("INSTRUMENTATION_STATUS: connect_stage=cold start\n"
                  "INSTRUMENTATION_STATUS: connect_stage=catalog and public guide recreation\n"
                  "INSTRUMENTATION_RESULT: shortMsg=Process crashed.\n"
                  "java.lang.IllegalStateException: must-not-survive\n")
        result = summarize(output, "full")
        self.assertEqual(result["outcome"], "no-result")
        self.assertEqual(result["stage"], "catalog and public guide recreation")
        self.assertTrue(result["process_crashed"])
        self.assertNotIn("must-not-survive", json.dumps(result))

    def test_unknown_output_cannot_become_a_receipt_or_success(self):
        output = ("INSTRUMENTATION_STATUS: connect_stage=must-not-survive\n"
                  "INSTRUMENTATION_RESULT: connect_result=FAIL must-not-survive AssertionError\n"
                  "INSTRUMENTATION_RESULT: connect_case=must-not-survive\n")
        result = summarize(output, "full")
        self.assertEqual(result["outcome"], "failed")
        self.assertEqual(result["stage"], "start")
        self.assertNotIn("must-not-survive", json.dumps(result))

    def test_oversized_output_is_rejected_without_content(self):
        result = summarize("must-not-survive" * 3000, "full")
        self.assertEqual(result["outcome"], "invalid-output")
        self.assertNotIn("must-not-survive", json.dumps(result))

    def test_unknown_exception_name_is_not_exported(self):
        result = summarize("INSTRUMENTATION_RESULT: connect_result=FAIL catalog PrivateDetail\n", "full")
        self.assertEqual(result["outcome"], "failed")
        self.assertEqual(result["failure"], "OtherFailure")
        self.assertNotIn("PrivateDetail", json.dumps(result))

    def test_failure_wins_over_conflicting_success(self):
        result = summarize("INSTRUMENTATION_RESULT: connect_case=full\n"
                           "INSTRUMENTATION_RESULT: connect_result=FAIL catalog AssertionError\n"
                           "INSTRUMENTATION_RESULT: connect_result=PASS\nINSTRUMENTATION_CODE: -1\n", "full")
        self.assertEqual(result["outcome"], "failed")

    def test_unknown_failure_stage_also_wins_over_success(self):
        result = summarize("INSTRUMENTATION_RESULT: connect_case=full\n"
                           "INSTRUMENTATION_STATUS: connect_stage=catalog\n"
                           "INSTRUMENTATION_RESULT: connect_result=FAIL private-stage PrivateDetail\n"
                           "INSTRUMENTATION_RESULT: connect_result=PASS\nINSTRUMENTATION_CODE: -1\n", "full")
        self.assertEqual(result["outcome"], "failed")
        self.assertEqual(result["stage"], "catalog")
        self.assertEqual(result["failure"], "OtherFailure")
        self.assertNotIn("private-stage", json.dumps(result))
        self.assertNotIn("PrivateDetail", json.dumps(result))

    def test_closed_before_auth_keeps_only_public_terminal_fields(self):
        stage = "engine attempt 1 closed before auth ENGINE cleanup 0"
        result = summarize("INSTRUMENTATION_STATUS: connect_stage=engine attempt 1 auth\n"
                           "INSTRUMENTATION_STATUS: connect_stage=" + stage + "\n"
                           "INSTRUMENTATION_RESULT: connect_result=FAIL " + stage + " AssertionError\n"
                           "INSTRUMENTATION_CODE: 0\n", "engine-startup")
        self.assertEqual(result["outcome"], "failed")
        self.assertEqual(result["stage"], stage)
        self.assertEqual(result["failure"], "AssertionError")
        self.assertEqual(result["checkpoints"], ["engine attempt 1 auth", stage])

    def test_second_attempt_keeps_earlier_terminal_and_unwrapped_eof(self):
        stages = ["engine attempt 1 closed NONE cleanup 0", "engine attempt 1 complete",
                  "engine attempt 2 hello", "engine attempt 2 auth"]
        output = "".join("INSTRUMENTATION_STATUS: connect_stage=" + stage + "\n" for stage in stages)
        output += "INSTRUMENTATION_RESULT: connect_result=FAIL engine attempt 2 auth EOFException\n"
        result = summarize(output, "engine-startup")
        self.assertEqual(result["checkpoints"], stages)
        self.assertEqual(result["stage"], "engine attempt 2 auth")
        self.assertEqual(result["failure"], "EOFException")

    def test_engine_checkpoint_trace_is_bounded_and_drops_unknown_values(self):
        output = ("INSTRUMENTATION_STATUS: connect_stage=engine attempt 1 hello\n"
                  "INSTRUMENTATION_STATUS: connect_stage=engine attempt 1 auth\n") * 100
        output += "INSTRUMENTATION_STATUS: connect_stage=engine attempt 1 closed private-detail cleanup 2\n"
        output += "INSTRUMENTATION_STATUS: connect_stage=engine attempt 2 eof\n"
        result = summarize(output, "engine-startup")
        self.assertEqual(len(result["checkpoints"]), 32)
        self.assertEqual(result["stage"], "engine attempt 2 eof")
        self.assertNotIn("private-detail", json.dumps(result))

    def test_upgrade_success_cannot_stand_in_for_ledger_loss_case(self):
        output = ("INSTRUMENTATION_STATUS: connect_stage=legacy complete\n"
                  "INSTRUMENTATION_RESULT: connect_case=engine-upgrade\n"
                  "INSTRUMENTATION_RESULT: connect_result=PASS\nINSTRUMENTATION_CODE: -1\n")
        self.assertEqual(summarize(output, "engine-upgrade")["outcome"], "passed")
        self.assertEqual(summarize(output, "engine-ledger-loss")["outcome"], "invalid-result")

    def test_expected_engine_rejection_is_not_itself_a_case_pass(self):
        stage = "missing ledger attempt 2 closed before auth ENGINE cleanup 0"
        output = "INSTRUMENTATION_STATUS: connect_stage=" + stage + "\n"
        result = summarize(output, "engine-ledger-loss")
        self.assertEqual(result["outcome"], "no-result")
        self.assertEqual(result["stage"], stage)
        output += ("INSTRUMENTATION_RESULT: connect_result=FAIL missing ledger verify rejection AssertionError\n"
                   "INSTRUMENTATION_RESULT: connect_case=engine-ledger-loss\n"
                   "INSTRUMENTATION_RESULT: connect_result=PASS\nINSTRUMENTATION_CODE: -1\n")
        self.assertEqual(summarize(output, "engine-ledger-loss")["outcome"], "failed")


if __name__ == "__main__":
    unittest.main()
