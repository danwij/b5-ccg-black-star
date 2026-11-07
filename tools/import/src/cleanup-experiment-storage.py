"""Archive and prune ONLY the verified storage-audit file lists; never delete directories."""
import argparse
import collections
from concurrent.futures import ThreadPoolExecutor
import functools
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import time
import zipfile


def sha(data):
    return hashlib.sha256(data).hexdigest()


def rows(path):
    with gzip.open(path, "rt", encoding="utf-8") as stream:
        for line in stream:
            yield json.loads(line)


def save(path, value):
    temp = path.with_suffix(path.suffix + ".tmp")
    temp.write_text(json.dumps(value, indent=2) + "\n", encoding="utf-8")
    for attempt in range(41):
        try:
            os.replace(temp, path)
            return
        except PermissionError:
            if attempt == 40:
                raise
            time.sleep(.025)


def locked_archive(path):
    """Deny archive writes/deletes while pruning/restoring on Windows."""
    if os.name != "nt":
        return open(path, "rb")
    import ctypes
    import msvcrt
    from ctypes import wintypes
    create = ctypes.WinDLL("kernel32", use_last_error=True).CreateFileW
    create.argtypes = [wintypes.LPCWSTR, wintypes.DWORD, wintypes.DWORD, wintypes.LPVOID, wintypes.DWORD, wintypes.DWORD, wintypes.HANDLE]
    create.restype = wintypes.HANDLE
    handle = create(str(path), 0x80000000, 1, None, 3, 0x80, None)
    if handle == ctypes.c_void_p(-1).value:
        raise ctypes.WinError(ctypes.get_last_error())
    return os.fdopen(msvcrt.open_osfhandle(handle, os.O_RDONLY | os.O_BINARY), "rb")


class Cleanup:
    def __init__(self, workspace, output, audit, resume=False):
        self.workspace = Path(workspace).resolve()
        self.root = (self.workspace / ".b5-experiments").resolve()
        self.output = Path(output).resolve()
        self.audit = Path(audit).resolve()
        if not self.output.is_relative_to(self.workspace) or self.output.is_relative_to(self.root):
            raise ValueError("Cleanup archive must be inside workspace and outside experiments")
        if self.output.exists() and not resume:
            raise ValueError("Use a fresh cleanup directory, or --resume")
        self.output.mkdir(parents=True, exist_ok=True)
        self.report_path = self.output / "cleanup-result.json"
        self.report = json.loads(self.report_path.read_text()) if self.report_path.exists() else {
            "schema": "b5.storage-cleanup.v1", "status": "preparing", "startedAt": time.time(),
            "workspace": str(self.workspace), "deletedFiles": 0, "deletedBytes": 0, "skippedFiles": 0,
            "missingFiles": 0, "restoredFiles": 0, "restoredBytes": 0}
        if self.report["workspace"] != str(self.workspace):
            raise ValueError("Workspace changed")
        self.protected = set()
        self.clones = set()
        boundaries = self.output / "boundaries.json"
        if boundaries.exists():
            data = boundaries.read_bytes()
            if sha(data) != self.report.get("boundarySha256"):
                raise ValueError("Pinned storage boundaries changed")
            record = json.loads(data)
            self.protected.update(record["protected"])
            self.clones.update(record["clones"])
        else:
            inventory = self.audit / "2026-11-07-v3/inventory.jsonl.gz"
            print(json.dumps({"phase": "loading-boundaries"}), flush=True)
            for item in rows(inventory):
                if item.get("frozen"):
                    self.protected.add(item["frozen"].replace("\\", "/").casefold())
                if item.get("clone"):
                    self.clones.add(item["clone"].replace("\\", "/").casefold())
            save(boundaries, {"protected": sorted(self.protected), "clones": sorted(self.clones)})
            self.report["boundarySha256"] = sha(boundaries.read_bytes())
            save(self.report_path, self.report)

    def target(self, relative, cache=False):
        relative = relative.replace("\\", "/")
        supplied = Path(relative)
        if supplied.is_absolute() or ".." in supplied.parts or not supplied.parts:
            raise ValueError("Unsafe manifest path: " + relative)
        path = self.root / supplied
        absolute = path.resolve()
        if not absolute.is_relative_to(self.root):
            raise ValueError("Target escapes experiment directory: " + relative)
        lower = relative.casefold()
        if lower.split("/")[0] in ["computer-training", "paired-continuations"]:
            raise ValueError("Training data is protected")
        ancestors = set()
        parent = supplied.parent
        while str(parent) != ".":
            ancestors.add(parent.as_posix().casefold())
            parent = parent.parent
        if ancestors & self.protected:
            raise ValueError("Frozen snapshot is protected: " + relative)
        clone = max((c for c in self.clones if lower.startswith(c + "/")), key=len, default=None)
        if clone is None:
            raise ValueError("Only audited validation copies may be pruned")
        tail = lower[len(clone) + 1:]
        if cache:
            if not set(supplied.parts) & {".vite", ".vite-temp", "__pycache__"}:
                raise ValueError("Not an approved cache")
        elif not any(tail.startswith(prefix) for prefix in ["node_modules/", "card_images/", "graphics/", "rule_books/", "tools/import/out/"]):
            raise ValueError("Not an approved duplicate category")
        if path.is_symlink() or absolute != Path(os.path.abspath(path)):
            raise ValueError("Refuse linked target: " + relative)
        if path.suffix == ".cpuprofile" or ".sqlite" in path.name or path.name == "frozen-run.json":
            raise ValueError("Evidence file is protected")
        return path

    def prepare(self):
        archive = self.output / "retained-originals.zip"
        if archive.exists():
            if "archiveSha256" not in self.report or sha(archive.read_bytes()) != self.report["archiveSha256"]:
                raise ValueError("Existing retention archive is not verified")
            return
        paths = ["cleanup-review.json", "retained-originals.jsonl.gz", "2026-11-07-v3/verified-duplicates.jsonl.gz",
                 "2026-11-07-output-copies/verified-duplicates.jsonl.gz", "2026-11-07-v3/safe-cache-candidates.json"]
        self.report["inputHashes"] = {}
        for relative in paths:
            source, target = self.audit / relative, self.output / "manifests" / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
            self.report["inputHashes"][relative] = sha(target.read_bytes())
        temp = self.output / ("retained-originals-" + str(time.time_ns()) + ".zip.tmp")
        seen, blocked = set(), []
        with zipfile.ZipFile(temp, "w", zipfile.ZIP_DEFLATED, compresslevel=1, allowZip64=True) as bundle:
            for index, item in enumerate(rows(self.output / "manifests/retained-originals.jsonl.gz")):
                path = Path(item["path"]).resolve()
                if not path.is_relative_to(self.workspace) or path.is_relative_to(self.root):
                    raise ValueError("Unexpected canonical original: " + str(path))
                try:
                    data = path.read_bytes()
                    if len(data) != item["bytes"] or sha(data) != item["sha256"]:
                        raise ValueError("original changed")
                    if item["sha256"] not in seen:
                        bundle.writestr("blobs/" + item["sha256"], data)
                        seen.add(item["sha256"])
                except (OSError, ValueError) as error:
                    blocked.append({"path": str(path), "sha256": item["sha256"], "reason": str(error)})
                if index % 1000 == 0:
                    print(json.dumps({"phase": "archiving", "originalFiles": index, "uniqueBlobs": len(seen)}), flush=True)
        # Read every archived blob back before permitting any deletion.
        with zipfile.ZipFile(temp) as bundle:
            for name in bundle.namelist():
                if sha(bundle.read(name)) != name.removeprefix("blobs/"):
                    raise ValueError("Retention archive verification failed")
        os.replace(temp, archive)
        os.chmod(archive, stat.S_IREAD)
        self.report.update(archiveSha256=sha(archive.read_bytes()), archiveBytes=archive.stat().st_size,
                           archiveBlobs=len(seen), blockedOriginals=blocked, status="archive-verified")
        save(self.report_path, self.report)
        print(json.dumps({"phase": "archive-verified", "bytes": self.report["archiveBytes"], "blockedOriginals": len(blocked)}), flush=True)

    def candidates(self):
        for relative in ["2026-11-07-output-copies/verified-duplicates.jsonl.gz", "2026-11-07-v3/verified-duplicates.jsonl.gz"]:
            for item in rows(self.output / "manifests" / relative):
                yield item, False
        for item in json.loads((self.output / "manifests/2026-11-07-v3/safe-cache-candidates.json").read_text()):
            yield item, True

    def apply(self, restore_prefix=None):
        self.prepare()
        for relative, expected in self.report["inputHashes"].items():
            if sha((self.output / "manifests" / relative).read_bytes()) != expected:
                raise ValueError("Pinned cleanup manifest changed")
        blocked = {(item["path"], item["sha256"]) for item in self.report.get("blockedOriginals", [])}
        with locked_archive(self.output / "retained-originals.zip") as handle, zipfile.ZipFile(handle) as archive:
            @functools.lru_cache(maxsize=128)
            def original_bytes(digest):
                data = archive.read("blobs/" + digest)
                if sha(data) != digest:
                    raise ValueError("Archived original hash mismatch")
                return data

            def process(candidate):
                item, cache = candidate
                relative = item["path"]
                if restore_prefix is not None and (cache or not (relative == restore_prefix.rstrip("/") or relative.startswith(restore_prefix.rstrip("/") + "/"))):
                    return "ignored", item, None
                try:
                    path = self.target(relative, cache)
                    if not cache and (item["retainedCopy"], item["sha256"]) in blocked:
                        return "skipped", item, "Canonical original changed; copy retained"
                    if restore_prefix is not None:
                        if path.exists():
                            return "ignored", item, None
                        data = original_bytes(item["sha256"])
                        path.parent.mkdir(parents=True, exist_ok=True)
                        with open(path, "xb") as output:
                            output.write(data)
                        return "restored", item, None
                    if not path.exists():
                        return "missing", item, None
                    before = path.stat()
                    if before.st_size != item["bytes"]:
                        return "skipped", item, "Size changed since audit"
                    if cache:
                        if before.st_mtime_ns != item["mtimeNs"]:
                            return "skipped", item, "Cache changed since audit"
                    else:
                        # Both retained content and candidate are hashed for this comparison.
                        data = path.read_bytes()
                        if sha(data) != item["sha256"] or sha(original_bytes(item["sha256"])) != item["sha256"]:
                            return "skipped", item, "Content differs from archived original"
                    after = path.stat()
                    if (before.st_size, before.st_mtime_ns, before.st_ino) != (after.st_size, after.st_mtime_ns, after.st_ino):
                        return "skipped", item, "File changed during verification"
                    path.unlink()
                    return "deleted", item, None
                except (OSError, ValueError, KeyError) as error:
                    return "skipped", item, str(error)

            self.report["status"] = "restoring" if restore_prefix is not None else "pruning"
            save(self.report_path, self.report)
            with ThreadPoolExecutor(max_workers=16) as pool:
                batch = []
                def complete(batch):
                    results = list(pool.map(process, batch))
                    journal = self.output / "actions.jsonl.gz"
                    with gzip.open(journal, "at", encoding="utf-8") as stream:
                        for status, item, reason in results:
                            if status == "ignored":
                                continue
                            self.report[status + "Files"] += 1
                            if status in ["deleted", "restored"]:
                                self.report[status + "Bytes"] += item["bytes"]
                            stream.write(json.dumps({"status": status, "path": item["path"], "bytes": item["bytes"], "sha256": item.get("sha256"), "reason": reason}) + "\n")
                    self.report["updatedAt"] = time.time()
                    save(self.report_path, self.report)
                    print(json.dumps({k: self.report[k] for k in ["status", "deletedFiles", "deletedBytes", "skippedFiles", "missingFiles", "restoredFiles"]}), flush=True)
                for candidate in self.candidates():
                    batch.append(candidate)
                    if len(batch) == 1024:
                        complete(batch)
                        batch = []
                if batch:
                    complete(batch)
            self.report.update(status="restored" if restore_prefix is not None else "complete", finishedAt=time.time())
            save(self.report_path, self.report)
            print(json.dumps(self.report), flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("workspace")
    parser.add_argument("output")
    parser.add_argument("--audit", default=".b5-storage-audits")
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--resume", action="store_true")
    parser.add_argument("--restore-prefix", help="Restore missing duplicate files for one experiment/path prefix")
    args = parser.parse_args()
    cleanup = Cleanup(args.workspace, args.output, args.audit, args.resume)
    lock = cleanup.output / "cleanup.lock"
    with open(lock, "x") as file:
        file.write(str(os.getpid()))
    try:
        if args.apply or args.restore_prefix is not None:
            cleanup.apply(args.restore_prefix)
        else:
            cleanup.prepare()
    finally:
        lock.unlink()


if __name__ == "__main__":
    main()
