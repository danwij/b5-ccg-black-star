# Memory toggles (2026-12-12)

One Docker image carries every candidate. Each toggle is an environment variable read once at start;
all are **off by default**, and off is the image's earlier behavior. Measure with the scripts below,
then a final build keeps only the chosen ones.

| Toggle | Off (default) | On | Where |
| --- | --- | --- | --- |
| `B5_SERVER_RUN` | `tsx`: `npx tsx apps/server/src/index.ts` | `compiled`: `node dist/server/compiled/index.mjs`, one ES module bundled at image build by the esbuild that tsx already installs | `tools/docker/start.sh`, `tools/docker/build-server.sh` |
| `B5_ENGINE_ALLOCATOR` | `system`: `bin/engine-service` | `mimalloc`: `bin/engine-service-mimalloc`, the same service (`b5_kernel::service`) on mimalloc, already a dependency | `tools/docker/start.sh`, `crates/b5-kernel/src/bin/engine-service-mimalloc.rs` |
| `B5_CATALOG_SINGLE_COPY` | unset | `1`: `/catalog` bodies serialized once and the card objects behind them released; one shared `catalogMap()`; the engine-service catalogue JSON is not kept but serialized again on a child restart | `apps/server/src/index.ts`, `packages/card-catalog/src/cards.ts`, `apps/server/src/rust-process-authority.ts` |
| `B5_HEALTHCHECK` | `node`: `node -e fetch(...)` | `curl` (already in the image) | `tools/docker/healthcheck.sh` |
| `B5_PLANNER_KNOWN` | unset: the planner's search keeps a copy of each state it has read | `digest`: it keeps a SHA-256 of the state's JSON instead | `crates/b5-kernel/src/engine/planner.rs` (`keep_known_digests`) |

`MALLOC_ARENA_MAX` (glibc) and `MIMALLOC_PURGE_DELAY` reach the engine-service child unchanged: it
inherits the server's environment.

Card instances (candidate 6) were checked and need no toggle: an instance names its printing by
`definitionId`. The only whole `CardDefinition` copies in a match are `eventDefinitionSnapshot` and
`copiedCard.definition`. The rules need both, and they are part of the shared saved-game format.

## Why the toggles leave behavior unchanged

- The `/catalog`, `/catalog/ranges`, `/practice/decks` and `/practice/players` bodies were compared
  byte for byte across `tsx`/`compiled` × catalog toggle off/on, for admin and player: all identical.
  The single copy serializes the same objects at start that each request serialized before, and
  nothing changes them after start. No server code writes to the catalog map.
- Planner digests: equal states give equal JSON, so a lookup finds the same entry. Two equal states
  with map keys in a different order would only miss the cache and compute their reads again. The
  case suite and self-play games run with `B5_PLANNER_KNOWN=digest` (the `selfplay` binary and the
  case harness read it too) and must decide exactly as without it.

## Measuring (do not start until agreed; one heavy run at a time)

Both scripts take `.b5-experiments/rust-port-lanes/perf/timing.lock` and refuse a non-empty results
directory. Docker runs in its own VM, where the host core masks cannot be applied.

Runtime memory matrix: all off, each toggle alone, all on. Each configuration and workload runs in a
fresh container. The workloads are 1, 4 and 8 two-seat games at once, and the 10-seat games 271
and 277:

    docker build -t b5-server:toggles .
    node tools/measure/memory-toggles.mjs --image b5-server:toggles --out .b5-experiments/memory-toggles-<date>

The games run through the real server with `B5_MEASURE_GAMES=<token>`, a measurement-only route
(`POST /measure/game`, `POST /measure/stop`) that does not exist when the variable is unset. Every
seat is a computer on the default player, and `B5_MEASURE_UNTIMED=1` lets the Rust search ignore its
deadline, so toggles can be compared decision for decision.

Each run records:
- the container's cgroup `memory.peak`, and the VmHWM of the server and engine-service processes;
- wall time, and a final-state digest per game;
- Node CPU profiles from `--cpu-prof`;
- the server log, the configuration and the image id.

The engine-service child is not CPU-profiled: the image has no sampler for it.

Rust build cost per release setting (default, `CODEGEN_UNITS` 64 and 256, `STRIP=symbols`; release
debug info is already off by default). The script records:
- the peak memory, wall time and binary size of each `cargo build --bin`;
- the extra cost of the mimalloc twin;
- the engine's speed in self-play: the 3 parity games and both 10-seat games, with decisions
  compared to the default setting.

    bash tools/measure/build-memory.sh .b5-experiments/memory-toggles-<date>
