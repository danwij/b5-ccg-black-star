# Rust port TypeScript reference: `rust-reference-v1`

Recorded 2026-11-23 as phase 0 of the [Rust port completion plan](../RUST_PORT_COMPLETION_PLAN.md).

The annotated tag `rust-reference-v1` points to commit `ba8184f3b37d2c792143a6c7610656f4d62f0580` on branch `rust-port`. That commit's TypeScript engine is the compatibility oracle for the Rust port. Any later change to TypeScript game behavior needs a matching Rust change in the same commit, or must wait until parity is reached.

## Commits since `master` (`96484b7e`)

| Commit | Content |
| --- | --- |
| `fbbf199f` | Line-ending normalization only (CRLF to LF) in `engine.ts`, `model.ts`, `gateway.ts` and `match-session.ts` |
| `f2b29146` | Fix: validate untrusted deck entries before creating cards; new tables use a random seed and a private HMAC-SHA256 counter stream instead of the shared fixed seed 11 |
| `a10d0005` | Fix: Babylon 5 influence floor of zero (R2, 1999-07-16); ISA repair records the damage actually removed; Affirmation of Peace public ballots name the conflict |
| `eb443266` | Fix: contain WebSocket transport failures per connection; restored lobbies keep each seat's acknowledgement and submitted deck |
| `41b2d53b` | In-progress Rust kernel, Neon addon, server kernel backends, parity tooling and the shared influence payment planner |
| `58557308` | Client: sorted hand display and expanded conflict briefings |
| `102d020b` | Rust port completion plan |
| `ba8184f3` | Validation workspaces also copy `tools/kernel-parity`, which `core.test.ts` imports |

Branch `rust-port-backup` (`9f154b6e`) keeps the original unsplit snapshot. Its final tree is identical to `102d020b`.

## Toolchain

Windows 10.0.26200 x64, 20 logical processors. Node v26.11.1, npm 11.20.0, TypeScript 5.9.3, Vitest 4.1.12, rustc 1.97.1, cargo 1.97.1.

## Validation

Workspace: `.b5-experiments/rust-reference-v1-20261123/validation`, created with `npm run experiment:workspace -- .b5-experiments/rust-reference-v1-20261123/validation --assets`. Shared dependency key `9faa107e5fa2a306feeb9078d8533f38f8f9c486e67e439336a09a11b7aaa6dc` (manifest SHA-256 `7472f62057c7d5a2dc889e003b9f532216401e47c99090f12191c03b2237bcc5`). Logs are kept beside the workspace, and each run's `summary.json` and `vitest.json` are under `validation/.test-results/`.

| Run | Command | Typecheck | Deck library | Vitest |
| --- | --- | --- | --- | --- |
| 1 (`2026-11-23T21-30-20-286Z-full-2392`) | `npm run test:validate` | pass | pass | 50,554 passed, 3 failed, 15 skipped; 3 of 976 files failed |
| 2 (`2026-11-23T21-44-25-214Z-full-31196`) | `npm run test:validate -- --workers 12` | pass | pass | 50,563 passed, 1 failed, 8 skipped; 1 of 976 files failed |

Every failure was a timeout in a test that starts real servers or worker processes:

- Run 1: `access-control.test.ts` (the authorization test server did not start in time). There were also 60-second timeouts in `benchmark-computer-workers.test.ts` and in two `tune-computer-weights.test.ts` cases. Run 1 overlapped with a Rust build.
- Run 2: one `tune-computer-weights.test.ts` case ("prefills baseline games before overlapping candidate workers") hit its 60-second timeout.

Run in isolation in the same workspace, all three files passed (17 tests, `rerun-timeouts.log`). `tune-computer-weights.test.ts` passed in three further isolated runs, each taking about 10 seconds of test time (`rerun-tune-1..3.log`). Every rules fixture and card-matrix test passed in both full runs.

Raising the timeouts was not enough. Under full-suite load one tuning worker took 253 seconds, exceeded its own evaluation deadline, and changed the test outcome (`.b5-experiments/rust-reference-v1-timeouts-20261123`). Instead, `npm run test:validate` now runs these three process-timing files in a separate single-worker Vitest stage (`vitest-isolated`) after the parallel suite. The test files and the engine are unchanged.

| Run | Command | Typecheck | Deck library | Vitest |
| --- | --- | --- | --- | --- |
| 3 (`2026-11-23T22-26-33-211Z-full-42832`, workspace `rust-reference-v1-isolated-20261123`) | `npm run test:validate` (default workers) | pass | pass | **passed**: 50,547 in the parallel stage plus 17 in the isolated stage; 0 failed, 8 skipped |

The full TypeScript gate is green for the reference engine.

Rust checks on the same commit:

- `cargo clippy --locked --all-targets --all-features` passes the crate's forbid rules (`unsafe_code`, `unwrap_used`) with 263 warnings.
- `cargo test --locked` passes 133 tests.
- The resident parity runner (`tools/kernel-parity/resident-finish.ts`) passed against the same Rust sources before the history split.

No computer-player match evaluations were run.
