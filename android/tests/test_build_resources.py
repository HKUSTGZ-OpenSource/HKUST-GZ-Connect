"""Exercise the real APK resource staging without invoking Android SDK tools."""
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
import build


class ResourceStagingTests(unittest.TestCase):
    def test_current_and_upgrade_packages_stage_all_reviewed_assets(self):
        _, current_code = build.version()
        with TemporaryDirectory() as location:
            for name, code in [("current", current_code), ("prior", current_code - 1)]:
                with self.subTest(package=name):
                    stage = Path(location) / name
                    output = stage / "resources.apk"
                    with patch.object(build, "run") as sdk:
                        build.resources(stage, output, code)
                    assets = stage / "assets"
                    expected = {
                        "builtin-resources.json": build.CATALOG.read_bytes(),
                        build.NOTICES.name: build.NOTICES.read_bytes(),
                        build.network_guide.NAME: build.network_guide.document(),
                    }
                    self.assertEqual({p.name: p.read_bytes() for p in assets.iterdir()}, expected)
                    self.assertEqual((stage / "res/mipmap-nodpi/ic_launcher.png").read_bytes(),
                                     build.CREST.read_bytes())
                    calls = [call.args for call in sdk.call_args_list]
                    self.assertEqual([args[1] for args in calls], ["compile", "compile", "link"])
                    link = calls[-1]
                    self.assertEqual(link[link.index("-A") + 1], assets)
                    self.assertEqual(link[link.index("--version-code") + 1], str(code))
                    self.assertEqual(link[link.index("-o") + 1], output)

    def test_resource_staging_rejects_a_file_in_place_of_the_asset_directory(self):
        with TemporaryDirectory() as location:
            stage = Path(location)
            (stage / "assets").write_bytes(b"occupied synthetic staging path")
            with patch.object(build, "run") as sdk:
                with self.assertRaises(FileExistsError):
                    build.resources(stage, stage / "resources.apk", build.version()[1])
                sdk.assert_not_called()


if __name__ == "__main__":
    unittest.main()
