"""Verify redundant validation-workspace copies of tools/import/out against retained originals."""
import collections
from concurrent.futures import ThreadPoolExecutor
import functools
import gzip
import hashlib
import json
from pathlib import Path
import sys
import time

root = Path(sys.argv[1]).resolve()
inventory = Path(sys.argv[2]).resolve()
output = Path(sys.argv[3]).resolve()
output.mkdir(parents=True, exist_ok=False)
files = []
with gzip.open(inventory, "rt", encoding="utf-8") as stream:
    for line in stream:
        item = json.loads(line)
        if not item.get("clone") or item.get("frozen"):
            continue
        relative = item["path"][len(item["clone"]) + 1:].replace("\\", "/")
        if relative.startswith("tools/import/out/"):
            files.append((item, relative))
print(json.dumps({"phase": "verify-copied-outputs", "files": len(files), "bytes": sum(f[0]["bytes"] for f in files)}), flush=True)


def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


@functools.lru_cache(maxsize=None)
def original(relative):
    path = root / relative
    if not path.is_file():
        return None
    stat = path.stat()
    digest = sha(path)
    if path.stat().st_mtime_ns != stat.st_mtime_ns:
        return None
    return stat.st_size, digest, stat.st_mtime_ns


def verify(pair):
    item, relative = pair
    canonical = original(relative)
    if canonical is None or canonical[0] != item["bytes"]:
        return "different", item, relative, None
    path = root / ".b5-experiments" / item["path"]
    copied = sha(path)
    if path.stat().st_mtime_ns != item["mtimeNs"]:
        return "changed", item, relative, None
    return ("equal" if copied == canonical[1] else "different"), item, relative, copied


totals = collections.Counter()
by_directory = collections.Counter()
unique = {}
started = time.time()
with ThreadPoolExecutor(max_workers=8) as pool, gzip.open(output / "verified-duplicates.jsonl.gz", "wt", encoding="utf-8") as stream:
    for offset in range(0, len(files), 128):
        for status, item, relative, digest in pool.map(verify, files[offset:offset + 128]):
            totals[status] += item["bytes"]
            if status == "equal":
                stream.write(json.dumps({"path": item["path"], "bytes": item["bytes"], "retainedCopy": str(root / relative), "sha256": digest}) + "\n")
                by_directory["/".join(relative.split("/")[:4])] += item["bytes"]
                unique[str(root / relative)] = {"bytes": item["bytes"], "sha256": digest, "mtimeNs": original(relative)[2]}
        print(json.dumps({"verifiedFiles": min(offset + 128, len(files)), "totalFiles": len(files), "duplicateBytes": totals["equal"]}), flush=True)
changed_originals = [path for path, info in unique.items() if not Path(path).exists() or Path(path).stat().st_mtime_ns != info["mtimeNs"]]
report = {"schema": "b5.copied-output-audit.v1", "seconds": time.time() - started, "totals": dict(totals), "byDirectory": dict(by_directory),
          "retainedOriginals": unique, "changedOriginals": changed_originals,
          "policy": "No deletion performed. Only exact-hash duplicate outputs in unfrozen validation workspace copies are listed. Keep canonical originals, unique/changed files, profiles and provenance. Recheck both copies before deletion."}
(output / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
print(json.dumps({"complete": True, "totals": dict(totals), "changedOriginals": changed_originals}), flush=True)
