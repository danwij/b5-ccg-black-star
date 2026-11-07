import contextlib
import gzip
import hashlib
import io
import json
from pathlib import Path
import runpy
import stat
import tempfile
import unittest

Cleanup = runpy.run_path(str(Path(__file__).with_name("cleanup-experiment-storage.py")))["Cleanup"]


class CleanupTests(unittest.TestCase):
    def test_archive_precedes_pruning_changed_files_stay_and_restore_is_non_destructive(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            def write(relative, data=b"original"):
                path = root / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(data)
                return path
            def gz(relative, items):
                path = root / relative
                path.parent.mkdir(parents=True, exist_ok=True)
                with gzip.open(path, "wt", encoding="utf-8") as stream:
                    for item in items:
                        stream.write(json.dumps(item) + "\n")
            prefix = "old/validation"
            canonical = write("node_modules/example.js")
            original = {"path": str(canonical), "bytes": 8, "sha256": hashlib.sha256(b"original").hexdigest()}
            candidate = write(f".b5-experiments/{prefix}/node_modules/example.js")
            changed = write(f".b5-experiments/{prefix}/node_modules/changed.js", b"modified")
            cache = write(f".b5-experiments/{prefix}/node_modules/.vite/cache", b"cache")
            runtime = [{"path": f"{prefix}/node_modules/{name}", "bytes": 8, "retainedCopy": str(canonical), "sha256": original["sha256"]} for name in ["example.js", "changed.js"]]
            audit = root / "audit"
            gz("audit/2026-11-07-v3/inventory.jsonl.gz", [
                {"path": runtime[0]["path"], "clone": prefix, "frozen": None},
                {"path": "old/frozen/package.json", "clone": None, "frozen": "old/frozen"}])
            gz("audit/retained-originals.jsonl.gz", [original])
            gz("audit/2026-11-07-v3/verified-duplicates.jsonl.gz", runtime)
            gz("audit/2026-11-07-output-copies/verified-duplicates.jsonl.gz", [])
            write("audit/cleanup-review.json", b"{}")
            write("audit/2026-11-07-v3/safe-cache-candidates.json", json.dumps([
                {"path": f"{prefix}/node_modules/.vite/cache", "bytes": 5, "mtimeNs": cache.stat().st_mtime_ns}]).encode())
            with contextlib.redirect_stdout(io.StringIO()):
                cleanup = Cleanup(root, root / "cleanup", audit)
                with self.assertRaises(ValueError):
                    cleanup.target("../outside")
                with self.assertRaises(ValueError):
                    cleanup.target("old/frozen/package.json")
                with self.assertRaises(ValueError):
                    cleanup.target("computer-training/data.json")
                cleanup.apply()
                self.assertFalse(candidate.exists())
                self.assertFalse(cache.exists())
                self.assertEqual(changed.read_bytes(), b"modified")
                self.assertEqual(canonical.read_bytes(), b"original")
                self.assertEqual(cleanup.report["deletedFiles"], 2)
                self.assertEqual(cleanup.report["deletedBytes"], 13)
                self.assertEqual(cleanup.report["skippedFiles"], 1)
                cleanup.apply(prefix)
                self.assertEqual(candidate.read_bytes(), b"original")
                self.assertEqual(changed.read_bytes(), b"modified")
                # Even a damaged archive cannot cause an unverified deletion on resume.
                archive = root / "cleanup/retained-originals.zip"
                archive.chmod(stat.S_IWRITE | stat.S_IREAD)
                archive.write_bytes(b"corrupted")
                with self.assertRaises(ValueError):
                    cleanup.apply()
                self.assertEqual(candidate.read_bytes(), b"original")


if __name__ == "__main__":
    unittest.main()
