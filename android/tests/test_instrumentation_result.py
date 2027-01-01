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


if __name__ == "__main__":
    unittest.main()
