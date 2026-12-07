# Experiment storage cleanup

`.b5-experiments`, `.b5-runtime-store` and stray test folders grow with every validation and evaluation
run. This protocol frees the regenerable part. It keeps the evidence that `AGENTS.md` requires: results,
profiles, timings, memory samples, seeds, configuration, replay data, frozen snapshots and the store
entries they reference.

Tool: `tools/import/src/experiment-cleanup.mjs` (tested in `experiment-cleanup.test.ts`).

## Quick build cleanup

Old Cargo output in the worktrees grows fastest. This command reads only `crates/*/target` in every
git worktree, so it is quick and can run while workers are building:

```
node tools/import/src/experiment-cleanup.mjs builds --apply
```

It removes build profiles other than `release` that have been idle for 24 hours (`--hours N`), and idle
incremental caches inside profiles still in use. Folders a running build has open are skipped. Without
`--apply` it only lists them. Removals are logged to `.b5-storage-audits/builds.jsonl`.

The steps below are the full protocol for everything else.

## Steps

1. **Quiet machine.** Wait until no evaluation, gate or validation run is going. The planner protects
   recent runs, but deleting while a run writes still costs time and adds noise.
2. **Plan (read-only).**

   ```
   npm run experiments:cleanup:plan
   ```

   This writes `.b5-storage-audits/cleanup-<timestamp>/plan.json` and `report.md`. The report lists:
   - reclaimable bytes per class;
   - the 40 largest top-level entries, split into reclaimable and kept;
   - the largest kept evidence files.

   Options:
   - `--keep-days N` (default 3): skips every run with anything changed within N days.
   - `--workspace-days N` (default 14): a validation workspace counts as stale after N days.
3. **Review.** Read `report.md`. Choose classes, not paths. Anything unexpected in a class means the class
   needs a fix first, not a manual exception.
4. **Apply the reviewed classes.**

   ```
   npm run experiments:cleanup:apply -- <plan.json> --classes build-cache,installed-deps
   ```

   Apply refuses plans older than 7 days. Before removing a candidate, it checks again that the candidate
   has not changed since the plan was made. It logs every action to `applied.jsonl` next to the plan.
5. **Keep the audit folder** (`plan.json`, `report.md`, `applied.jsonl`). It records what was removed and why.

Suggested cadence:
- after each full gate or large evaluation batch;
- whenever the disk holds more than about 100 GB.

## Classes

| Class | Removed | Kept | Restore |
|---|---|---|---|
| `build-cache` | Cargo build folders of any name (`target`, `lint-target`, `native`, `release`, …), recognized by a `CACHEDIR.TAG` carrying the standard cache-tag signature; `.vite`, `.vite-temp`, `__pycache__`, `.pytest_cache`, `.turbo`, `.parcel-cache`, `.eslintcache` | everything else | rebuilt on the next build |
| `shadow-catalog` | in shadow-run outputs (folders with `cases/`, `catalogs/` and `commands/`), catalog files that no case file cites by `catalogFile` | cited catalogs, cases, commands, summaries, logs | not needed: only cases replay catalogs |
| `installed-deps` | real `node_modules` installs over 1 MiB outside frozen snapshots | — | `npm ci` |
| `asset-copy` | files in `card_images`, `graphics` and `rule_books` of old full clones that are byte-identical (SHA-256) to the repository copy | differing or extra files | copy from the repository |
| `stale-workspace` | in validation workspaces past `--workspace-days`: copied source whose hash still matches `validation-workspace.json`, plus dependency junctions | the manifest, edited files, new files (results, logs, profiles), anything a tracked doc cites; adds `SLIMMED.json` | `npm run experiment:workspace` for a fresh workspace; the kept edits show the candidate change |
| `crate-target` | Cargo profile folders in `crates/*/target` other than `release` (`debug`, `probe`, …). Cargo never prunes stale artifacts there, so they grow with every build | `release` (the addon the shadow gate loads) | the next `cargo` build of that profile (a full rebuild) |
| `stray-test-dir` | `.b5-<name>-test-XXXXXX` temp folders left in the repository root by interrupted tests | — | — |
| `store-orphan` | `.b5-runtime-store/<kind>/<key>` snapshots that no retained link, `*.storage.json` or `validation-workspace.json` references (scanned in `.b5-experiments`, stray folders, `data`, `tools/import/out`) | every referenced snapshot | rerun `freezeComputerRun` from the recorded source |

## Worktrees

Session worktrees under `.claude/worktrees/<name>` are full checkouts, each with its own
`.b5-experiments`, stray test folders and `crates/b5-kernel/target`. Plan each one separately:

```
npm run experiments:cleanup:plan -- --root .claude/worktrees/<name>
```

The plan is still written under the main checkout's `.b5-storage-audits` (with the worktree name in the
folder name). Apply it the same way. To remove a worktree whose branch is merged, use the app's own cleanup
or archive the session instead. Removing the worktree itself is the owner's decision.

## Never removed

- Anything inside a frozen snapshot (a folder that holds `frozen-run.json`). This includes the snapshot's
  own `node_modules`.
- The targets of links. Links are never followed: removing one removes only the link.
- Result files, profiles (including partial worker checkpoints), timings, memory samples, seeds,
  configuration, replay databases and summaries. These are files outside the classes above.
- Paths cited in a git-tracked Markdown file (`.b5-experiments/...`).
- Anything in a run that changed within `--keep-days`.

Large evidence files stay where they are. If evidence itself has to shrink (for example, by compressing
old `.cpuprofile` files), that is a separate decision for the owner: it changes paths that reports may
cite.

## Notes

- Sizes are logical file lengths, not NTFS allocation.
- A slimmed workspace cannot rerun as it is. Create a fresh workspace and reapply the kept edits.
- The older audit scripts in `.b5-storage-audits/*.py` (2026-11-07) find duplicates but never delete. This
  protocol replaces them for routine cleanup.
