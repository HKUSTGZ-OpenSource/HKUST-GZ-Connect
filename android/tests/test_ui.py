"""Run public catalog, locale, contrast and UI handoff contracts on the host."""
import json
from pathlib import Path
import re
import unittest
import urllib.parse
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
RES = ROOT / "android/app/src/main/res"
DATA = ROOT / "desktop/assets/profiles/hkustgz/builtin-resources.json"
SRC = RES.parent / "java/org/hkustgz/connect"


def table(file, tag="string"):
    entries = ET.parse(file).findall(tag)
    values = {node.attrib["name"]: node.text for node in entries}
    if len(values) != len(entries):
        raise ValueError("duplicate resource")
    return values


def luminance(rgb):
    values = [int(rgb[i:i+2], 16) / 255 for i in (1, 3, 5)]
    linear = [n/12.92 if n <= 0.04045 else ((n+0.055)/1.055)**2.4 for n in values]
    return sum(a*b for a, b in zip(linear, [0.2126, 0.7152, 0.0722]))


class Contracts(unittest.TestCase):
    def test_catalog(self):
        raw = json.loads(DATA.read_text())
        self.assertEqual(raw["schemaVersion"], 1)
        rows = raw["resources"]
        self.assertLessEqual(len(rows), 128)
        self.assertLessEqual(DATA.stat().st_size, 256*1024)
        self.assertEqual(len({r["id"] for r in rows}), len(rows))
        policies = {}
        for item in rows:
            u = urllib.parse.urlsplit(item["url"])
            self.assertEqual(u.scheme, "https")
            self.assertEqual(u.netloc, u.hostname)
            self.assertRegex(u.hostname, r"^[a-z0-9.-]+$")
            self.assertIn(item["route"], ("campus", "direct"))
            self.assertEqual(policies.setdefault(u.hostname, item["route"]), item["route"])
            self.assertTrue(item["keywords"])
            for lang in ["zh", "en"]:
                self.assertTrue(item["localizedName"][lang])
                self.assertTrue(item["localizedDescription"][lang])
        self.assertEqual(set(policies.values()), {"direct", "campus"})

    def test_locales(self):
        for file in (RES / "values").glob("*.xml"):
            en, zh = table(file), table(RES / "values-zh" / file.name) if table(file) else {}
            self.assertEqual(en.keys(), zh.keys())
            for key, value in en.items():
                self.assertTrue(value and zh[key])
                self.assertEqual(sorted(re.findall(r"%\d+\$[ds]", value)),
                                 sorted(re.findall(r"%\d+\$[ds]", zh[key])))

    def test_contrast(self):
        colors = table(RES / "values/styles.xml", "color")
        for bg, fg in [("navy", "white"), ("navy", "gold"), ("warm", "muted"),
                       ("warm", "ink"), ("white", "gold_text"), ("white", "muted")]:
            bright, dim = sorted((luminance(colors[bg]), luminance(colors[fg])), reverse=True)
            self.assertGreaterEqual((bright+.05)/(dim+.05), 4.5, (bg, fg))

    def test_compact_layout_and_safe_insets(self):
        root = ET.parse(RES / "layout/activity_main.xml").getroot()
        prefix = "{http://schemas.android.com/apk/res/android}"
        self.assertEqual(root.get(prefix + "clipToPadding"), "true")
        view_ids = {node.get(prefix + "id"): node for node in root.iter()}
        for action in ("help", "connection"):
            target = view_ids["@+id/" + action]
            self.assertGreaterEqual(int(target.get(prefix + "minHeight").removesuffix("dp")), 48)
        english = table(RES / "values/strings.xml")
        self.assertLessEqual(max(map(len, english["idle"].split())), 9)
        self.assertLessEqual(len(english["search"]), 16)
        self.assertIn("domain", english["search_scope"])
        self.assertNotIn("setBackgroundBlurRadius", (SRC / "CampusLogin.java").read_text())

    def test_login_and_export_privacy(self):
        fields = ET.parse(RES / "layout/login.xml").findall(".//EditText")
        self.assertEqual(len(fields), 2)
        for field in fields:
            self.assertEqual(field.get("style"), "@style/Field")
            self.assertIn("flagNoPersonalizedLearning",
                          field.get("{http://schemas.android.com/apk/res/android}imeOptions"))
        styles = ET.parse(RES / "values/styles.xml")
        props = {v.get("name"): v.text for v in styles.findall("./style[@name='Field']/item")}
        self.assertEqual(props["android:saveEnabled"], "false")
        self.assertEqual(props["android:importantForAutofill"], "no")
        self.assertEqual(props["android:importantForContentCapture"], "no")
        login = (SRC / "CampusLogin.java").read_text()
        self.assertIn("FLAG_SECURE", login)
        self.assertNotIn("toString()", login)
        main = (SRC / "MainActivity.java").read_text()
        document = (SRC / "GuideDocument.java").read_text()
        self.assertIn("ACTION_CREATE_DOCUMENT", document)
        self.assertIn("SCHEME_CONTENT", document)
        self.assertIn("text/markdown", document)
        self.assertIn("network-integration.md", document)
        self.assertNotIn("file://", document + main)
        self.assertNotIn("getExternalStorage", document + main)
        self.assertNotIn("getPrimaryClip", document + main)
        self.assertNotIn("guide.txt", main)
        self.assertNotIn("String guide()", (SRC / "ServiceCatalog.java").read_text())


if __name__ == "__main__":
    unittest.main()
