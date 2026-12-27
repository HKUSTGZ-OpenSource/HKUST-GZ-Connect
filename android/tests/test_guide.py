"""Exercise the public Markdown from production inputs and malformed alternatives."""
from copy import deepcopy
import json
from pathlib import Path
import sys
import unittest
from urllib.parse import urlsplit

ANDROID = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ANDROID / "tools"))
import network_guide as guide


class GuideContract(unittest.TestCase):
    def setUp(self):
        self.school = json.loads(guide.SCHOOL.read_bytes())
        self.catalog = json.loads(guide.CATALOG.read_bytes())

    def test_complete_public_markdown(self):
        payload = guide.document()
        text = payload.decode("utf-8")
        self.assertTrue(text.startswith((ANDROID / "network-integration.md").read_text()))
        self.assertEqual(payload, guide.document())
        self.assertTrue(text.endswith("\n"))
        self.assertNotIn("\r", text)
        self.assertIn("Android", text)
        self.assertIn("校园网络", text)
        self.assertNotRegex(text.lower(), r"https?://|socks|127\.0\.0\.1|localhost|file://|/data/|listener")
        for row in self.catalog["resources"]:
            name = row["localizedName"]
            host = urlsplit(row["url"]).hostname
            self.assertIn(f'{name["zh"]} / {name["en"]} · {host} · {row["route"].upper()}', text)
        for section in ["directPartnerDomains", "campusDomains"]:
            for host in self.school["browser"][section]:
                self.assertIn("\n- " + host + "\n", text)
        self.assertLessEqual(len(payload), 64 * 1024)

    def test_only_reviewed_fields_are_projected(self):
        before = guide.directory(self.school, self.catalog)
        other = deepcopy(self.catalog)
        other["resources"][0]["url"] += "/ignored?arbitrary=private#unused"
        other["resources"][0]["keywords"] = ["unreviewed field"]
        self.assertEqual(before, guide.directory(self.school, other))

    def test_invalid_names_hosts_and_conflicts_stop_generation(self):
        row = self.catalog["resources"][0]
        for change in [{"route": "unknown"}, {"url": "http://outside.invalid"},
                       {"url": "https://example.org@outside.invalid"},
                       {"localizedName": {"zh": "bad\n# heading", "en": "English"}}]:
            other = deepcopy(self.catalog)
            other["resources"][0].update(change)
            with self.assertRaises(ValueError):
                guide.directory(self.school, other)
        other = deepcopy(self.catalog)
        other["resources"].append({**row, "route": "campus" if row["route"] == "direct" else "direct"})
        with self.assertRaises(ValueError):
            guide.directory(self.school, other)
        with self.assertRaises(ValueError):
            guide.checked(guide.SCHOOL, {"path": "wrong", "sha256": "0"*64})
        node = deepcopy(self.school)
        node["browser"]["campusDomains"].append("not-a-host\n# bad")
        with self.assertRaises(ValueError):
            guide.directory(node, self.catalog)


if __name__ == "__main__":
    unittest.main()
