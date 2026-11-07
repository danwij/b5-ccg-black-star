import contextlib
import gzip
import io
import json
from pathlib import Path
import runpy
import tempfile
import unittest

audit = runpy.run_path(str(Path(__file__).with_name("audit-experiment-storage.py")))["main"]


class StorageAuditTests(unittest.TestCase):
    def test_only_equal_copies_are_listed_and_protected_data_is_untouched(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            def write(path, data="same"):
                file = root / path
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text(data, encoding="utf-8")
                return file
            write("card_images/equal.png")
            write("card_images/changed.png", "live")
            clone = ".b5-experiments/old/validation"
            for name in ["apps", "packages"]:
                (root / clone / name).mkdir(parents=True)
            write(f"{clone}/AGENTS.md")
            write(f"{clone}/package.json", "{}")
            matched = write(f"{clone}/card_images/equal.png")
            write(f"{clone}/card_images/changed.png", "past")
            write(f"{clone}/node_modules/.vite/cache.bin", "cache")
            write(".b5-experiments/old/cpu.cpuprofile", "profile")
            write(".b5-experiments/old/frozen/frozen-run.json", '{"files": []}')
            write(".b5-experiments/old/frozen/node_modules/.vite/cache.bin", "frozen")
            write(".b5-experiments/computer-training/tmp/.vite/cache.bin", "training")
            output = root / "audit"
            with contextlib.redirect_stdout(io.StringIO()):
                audit(root, output)
            report = json.loads((output / "report.json").read_text())
            self.assertEqual(report["verifiedRecoverableDuplicateBytes"], {"card_images": 4})
            self.assertEqual(report["uniqueOrDifferentCloneBytes"], {"card_images": 4})
            self.assertEqual(report["safeCacheBytes"], 5)
            rows = [json.loads(line) for line in gzip.open(output / "verified-duplicates.jsonl.gz", "rt")]
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["retainedCopy"], str(root / "card_images/equal.png"))
            self.assertEqual(matched.read_text(), "same")
            self.assertTrue((root / ".b5-experiments/old/cpu.cpuprofile").exists())
            with self.assertRaises(FileExistsError):
                with contextlib.redirect_stdout(io.StringIO()):
                    audit(root, output)


if __name__ == "__main__":
    unittest.main()
