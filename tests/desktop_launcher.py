"""Validate the Windows launcher using an isolated copy and minimal local assets."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


@unittest.skipUnless(os.name == "nt", "Windows launcher")
class LauncherTests(unittest.TestCase):
    def test_check_from_an_unrelated_directory(self):
        source = Path(__file__).resolve().parents[1] / "desktop"
        with tempfile.TemporaryDirectory(prefix="Study Studio test ") as folder:
            root = Path(folder)
            desktop = root / "desktop"
            desktop.mkdir()
            for script in [*source.glob("*.py"), source / "Study Studio.cmd"]:
                shutil.copyfile(script, desktop / script.name)
            (root / "web" / "data").mkdir(parents=True)
            (root / "web" / "index.html").write_bytes(b"<head><!--DESKTOP--></head>")
            (root / "web" / "data" / "catalog.json").write_bytes(b"{}")
            result = subprocess.run(
                [str(desktop / "Study Studio.cmd"), "--check"],
                cwd=root, timeout=45, capture_output=True,
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
            self.assertEqual(result.returncode, 0)
            self.assertIn(b"desktop assets are ready", result.stdout)
            self.assertFalse(list(root.rglob("*.log")))


if __name__ == "__main__":
    unittest.main()
