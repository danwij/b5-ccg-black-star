"""Read-only storage audit. Writes reports to a fresh directory outside the audited tree."""
import argparse
import collections
import datetime
import gzip
import hashlib
import json
import os
from pathlib import Path
import time
import functools
from concurrent.futures import ThreadPoolExecutor


def digest(path):
    h = hashlib.sha256()
    with open(path, "rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def main(workspace, output, inventory_path=None):
    workspace, output = Path(workspace).resolve(), Path(output).resolve()
    root = workspace / ".b5-experiments"
    if output.is_relative_to(root):
        raise ValueError("Audit output must be outside the audited tree")
    output.mkdir(parents=True, exist_ok=False)
    started = time.time()
    files, snapshots, clones, skipped = [], [], [], []
    totals = collections.Counter()

    def walk(directory, frozen=None, clone=None):
        names = list(os.scandir(directory))
        by_name = {e.name: e for e in names}
        if "frozen-run.json" in by_name:
            frozen = str(Path(directory).relative_to(root))
            snapshots.append(frozen)
        if all(name in by_name for name in ["apps", "packages", "package.json", "AGENTS.md"]):
            clone = str(Path(directory).relative_to(root))
            clones.append(clone)
        for entry in names:
            if entry.is_symlink() or getattr(entry, "is_junction", lambda: False)():
                skipped.append({"path": entry.path, "reason": "symbolic link or Windows junction"})
                continue
            if entry.is_dir(follow_symlinks=False):
                walk(entry.path, frozen, clone)
            elif entry.is_file(follow_symlinks=False):
                stat = entry.stat(follow_symlinks=False)
                path = str(Path(entry.path).relative_to(root)).replace("\\", "/")
                item = {"path": path, "bytes": stat.st_size, "mtimeNs": stat.st_mtime_ns,
                        "frozen": frozen, "clone": clone}
                files.append(item)
                totals[path.split("/")[0]] += stat.st_size
        if Path(directory).parent == root:
            print(json.dumps({"phase": "inventory", "experiment": Path(directory).name, "files": len(files)}), flush=True)

    if inventory_path:
        with gzip.open(inventory_path, "rt", encoding="utf-8") as stream:
            files = [json.loads(line) for line in stream]
        snapshots = sorted({f["frozen"] for f in files if f["frozen"]})
        clones = sorted({f["clone"] for f in files if f["clone"]})
        for item in files:
            totals[item["path"].split("/")[0]] += item["bytes"]
    else:
        walk(root)
    print(json.dumps({"phase": "inventory-complete", "files": len(files), "snapshots": len(snapshots), "clones": len(clones)}), flush=True)
    # Cache only unchanged canonical file hashes, never trust names or modification times as equality proof.
    canonical_checks = {}
    duplicate_categories = collections.Counter()
    cache_bytes, changed, mismatch = 0, [], collections.Counter()
    frozen_by_root = collections.defaultdict(list)
    safe_cache, duplicates = [], []
    candidates = []
    with gzip.open(output / "inventory.jsonl.gz", "wt", encoding="utf-8") as inventory:
        for index, item in enumerate(files):
            inventory.write(json.dumps(item) + "\n")
            if item["frozen"]:
                frozen_by_root[item["frozen"]].append(item)
            parts = item["path"].split("/")
            if parts[0] in ["computer-training", "paired-continuations"]:
                continue
            path = root / item["path"]
            if not item["frozen"] and any(part in [".vite", ".vite-temp", "__pycache__"] for part in parts):
                if path.stat().st_mtime_ns != item["mtimeNs"]:
                    changed.append(item["path"])
                    continue
                safe_cache.append({"path": item["path"], "bytes": item["bytes"], "mtimeNs": item["mtimeNs"]})
                cache_bytes += item["bytes"]
                continue
            if not item["clone"] or item["frozen"]:
                continue
            relative = Path(item["path"]).relative_to(item["clone"])
            category = relative.parts[0]
            if category not in ["card_images", "graphics", "rule_books", "node_modules"]:
                continue
            candidates.append((item, relative, category))
    @functools.lru_cache(maxsize=None)
    def canonical(relative):
        original = workspace / relative
        try:
            stat = original.stat()
            if not original.is_file():
                return None
            sha = digest(original)
            if original.stat().st_mtime_ns != stat.st_mtime_ns:
                return None
            canonical_checks[str(original)] = stat.st_mtime_ns
            return stat.st_size, sha
        except FileNotFoundError:
            return None

    def verify(candidate):
        item, relative, category = candidate
        original = canonical(relative)
        if original is None or original[0] != item["bytes"]:
            return "different", candidate, None
        path = root / item["path"]
        try:
            sha = digest(path)
            if path.stat().st_mtime_ns != item["mtimeNs"]:
                return "changed", candidate, None
            return ("equal" if sha == original[1] else "different"), candidate, sha
        except FileNotFoundError:
            return "changed", candidate, None

    with ThreadPoolExecutor(max_workers=32) as pool, gzip.open(output / "verified-duplicates.jsonl.gz", "wt", encoding="utf-8") as dupout:
        for start in range(0, len(candidates), 2048):
            for status, (item, relative, category), sha in pool.map(verify, candidates[start:start + 2048]):
                if status == "changed":
                    changed.append(item["path"])
                elif status == "different":
                    mismatch[category] += item["bytes"]
                else:
                    row = {"path": item["path"], "bytes": item["bytes"], "retainedCopy": str(workspace / relative), "sha256": sha, "category": category}
                    duplicate_categories[category] += item["bytes"]
                    dupout.write(json.dumps(row) + "\n")
                    duplicates.append((item["clone"], category, item["bytes"]))
            print(json.dumps({"phase": "verify-copies", "verifiedFiles": min(start + 2048, len(candidates)), "totalCandidates": len(candidates), "duplicateBytes": sum(duplicate_categories.values())}), flush=True)
    for path, mtime in canonical_checks.items():
        if not Path(path).exists() or Path(path).stat().st_mtime_ns != mtime:
            changed.append(path)
    # Snapshot equality is a candidate for archival/deduplication, not permission to break original paths.
    signatures = collections.defaultdict(list)
    bad_manifests = []
    for snapshot, members in frozen_by_root.items():
        try:
            manifest = json.loads((root / snapshot / "frozen-run.json").read_text(encoding="utf-8"))
            signature = hashlib.sha256(json.dumps(sorted((f["path"].replace("\\", "/"), f["hash"]) for f in manifest["files"]), separators=(",", ":")).encode()).hexdigest()
            signatures[signature].append({"path": snapshot, "bytes": sum(f["bytes"] for f in members), "manifestFiles": len(manifest["files"])})
        except Exception as error:
            bad_manifests.append({"path": snapshot, "error": str(error)})
    groups = [group for group in signatures.values() if len(group) > 1]
    clone_totals = collections.defaultdict(collections.Counter)
    for clone, category, size in duplicates:
        clone_totals[clone][category] += size
    report = {"schema": "b5.storage-audit.v1", "startedAt": datetime.datetime.fromtimestamp(started, datetime.timezone.utc).isoformat(),
              "finishedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(), "root": str(root), "totalBytes": sum(totals.values()),
              "fileCount": len(files), "experimentBytes": dict(totals), "safeCacheBytes": cache_bytes, "safeCacheFiles": len(safe_cache),
              "verifiedRecoverableDuplicateBytes": dict(duplicate_categories), "duplicateCloneBreakdown": dict(clone_totals),
              "uniqueOrDifferentCloneBytes": dict(mismatch), "snapshotManifestEqualityGroups": groups,
              "snapshotEqualityNote": "Manifest signatures only; these groups are NOT verified whole-tree deletion candidates. Preserve original frozen paths and provenance.",
              "changedDuringAudit": changed, "skipped": skipped, "badManifests": bad_manifests,
              "policy": "No deletion performed. Keep all results, profiles, timing/memory evidence, seeds, configuration, unique source, training lineage and replay databases. Identical clone assets/dependencies may be removed only with a restoration manifest and retained canonical copy; clone reruns would require restoration. Cache list excludes frozen snapshots and training experiments."}
    (output / "report.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    (output / "safe-cache-candidates.json").write_text(json.dumps(safe_cache, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({k: report[k] for k in ["totalBytes", "fileCount", "safeCacheBytes", "verifiedRecoverableDuplicateBytes", "uniqueOrDifferentCloneBytes"]}), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("workspace")
    parser.add_argument("output")
    parser.add_argument("--inventory-from", help="Reuse a completed inventory; equality checks still re-read candidate contents")
    args = parser.parse_args()
    main(args.workspace, args.output, args.inventory_from)
