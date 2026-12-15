# Server memory (2026-12-12)

Since 2026-12-15 the image runs the Rust server (`crates/b5-server`), one process with no Node and no
engine-service child; the table below is the former Node server's configuration, kept as a record.
The measurement script below now reports the `b5-server` process.

The image runs one configuration, chosen by the owner after measuring five candidates side by side
(`.b5-experiments/memory-toggles-20261212-r3/summary.md`):

| Kept | Where | Measured effect (vs. before) |
| --- | --- | --- |
| The server runs as one prebuilt ES module (`node dist/server/compiled/index.mjs`), bundled at image build by the esbuild that tsx installs, instead of `npx tsx` | `Dockerfile`, `tools/docker/build-server.sh` | Node peak −200 to −300 MB in every workload |
| The planner's search keeps a SHA-256 of each state it has read instead of a copy | `crates/b5-kernel/src/engine/planner.rs` (`Known`) | engine peak −143 MB with 8 games at once, −30 MB with 1; faster |
| `engine-service` runs on mimalloc | `crates/b5-kernel/src/bin/engine-service.rs` | engine peak −115 MB with 8 games at once; no change with 1 |

All three together: container peak 1255 → 784 MB with 8 two-seat games at once, 698 → 494 MB with one,
864 → 668 MB on a ten-seat game (first 256 decisions). Every game decided exactly as before.

Dropped, no measurable effect: one shared catalogue copy, and a curl health check instead of Node.

Card instances need no change: an instance names its printing by `definitionId`. The only whole
`CardDefinition` copies in a match are `eventDefinitionSnapshot` and `copiedCard.definition`; the
rules need both, and they are part of the saved-game format.

`MIMALLOC_*` settings (such as `MIMALLOC_PURGE_DELAY`) reach the engine-service child unchanged: it
inherits the server's environment.

## Why the planner digest leaves decisions unchanged

Equal states give equal JSON, so a lookup finds the same entry. Two equal states with map keys in a
different order would only miss the cache and compute their reads again. Checked: the Rust case suite
(39894 pass / 158 unsupported) and self-play (3 parity games, ten-seat 271 and 277) decide exactly as
with whole copies.

## Measuring (one heavy run at a time)

Both scripts take `.b5-experiments/rust-port-lanes/perf/timing.lock` and refuse an existing results
directory. Docker runs in its own VM, where the host core masks cannot be applied.

Server memory under load, each workload in a fresh container: 1 and 8 two-seat games at once, and
ten-seat game 271 stopped after 256 computer decisions:

    docker build -t b5-server .
    node tools/measure/server-memory.mjs --image b5-server --out .b5-experiments/server-memory-<date>

The games run through the real server with `B5_MEASURE_GAMES=<token>`, a measurement-only route
(`POST /measure/game`, `POST /measure/stop`) that does not exist when the variable is unset. Every
seat is a computer on the default player; `B5_MEASURE_UNTIMED=1` lets the Rust search ignore its
deadline, so two runs can be compared decision for decision by their game digests. Each run records
the container's cgroup `memory.peak`, the VmHWM of the `b5-server` process, wall time, a final-state
digest per game, the server log and the image id. The server is not CPU-profiled: the image has no
sampler for it.

Rust build cost per release setting (default, `CODEGEN_UNITS` 64 and 256, `STRIP=symbols`): peak
memory, wall time and binary size of each `cargo build --bin`, then the engine's speed in self-play
(3 parity games and both ten-seat games), with decisions compared to the default setting:

    bash tools/measure/build-memory.sh .b5-experiments/build-memory-<date> [default cgu64 cgu256 strip]
