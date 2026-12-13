#!/bin/bash
# Rust build cost per release setting, one setting at a time (docs/server-memory.md). For each:
# a no-cache Docker build of engine-service and selfplay (build-step.sh records
# wall time, peak memory and binary size per binary), then the engine's speed with that setting:
# selfplay plays the 3 parity games and the two 10-seat games in a container, and every game's
# decisions must match the default setting's. Results go to <out>/build-<setting>/.
# usage: bash tools/measure/build-memory.sh <out dir, e.g. .b5-experiments/build-memory-<date>> [setting ...]
#   settings: default cgu64 cgu256 strip o1cgu256 o1cgu256j2 j1 j2 j4 cgu1j1 (default: the first four)
# Takes .b5-experiments/rust-port-lanes/perf/timing.lock. Docker runs in its VM: the host core
# masks (0xF0000 / 0xFFFF) cannot be applied there, so other work should not run meanwhile.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); repo=$(cd "$here/../.." && pwd)
main=$(cd "$(git -C "$repo" rev-parse --path-format=absolute --git-common-dir)/.." && pwd)
out=$(mkdir -p "$1" && cd "$1" && pwd); shift
settings=("${@:-default cgu64 cgu256 strip}"); settings=(${settings[*]})
lock="$main/.b5-experiments/rust-port-lanes/perf/timing.lock"
d2="$main/.claude/worktrees/stage-f-resident-17770e/.b5-experiments/rust-selfplay-df3e2739-20261208"
d10="$main/.b5-experiments/rust-selfplay-ten-20261210"
games=("$d2:centauri-home-intrigue__human-diplomacy__11" "$d2:centauri-shadows__non-aligned-coalition__12" "$d2:narn-war__non-aligned-coalition__12" "$d10:ten-seat__271" "$d10:ten-seat__277")
for s in "${settings[@]}"; do [ ! -e "$out/build-$s" ] || { echo "$out/build-$s exists: use a fresh results directory" >&2; exit 2; }; done
mkdir "$lock"; echo "build-memory $out" > "$lock/owner.txt"; trap 'rm -rf "$lock"' EXIT
git -C "$repo" rev-parse HEAD > "$out/build-commit.txt"; git -C "$repo" diff > "$out/build-uncommitted.diff"
docker build -q -f "$here/build-memory.Dockerfile" --target runner -t b5-build-memory-runner "$repo" > "$out/build-rust-image.txt"
for s in "${settings[@]}"; do
  case $s in
    default) args=() ;;
    cgu64) args=(--build-arg CODEGEN_UNITS=64) ;;
    cgu256) args=(--build-arg CODEGEN_UNITS=256) ;;
    strip) args=(--build-arg STRIP=symbols) ;;
    # The probe profile's code settings without incremental (release never is), as a quick server build.
    o1cgu256) args=(--build-arg OPT_LEVEL=1 --build-arg CODEGEN_UNITS=256) ;;
    o1cgu256j2) args=(--build-arg OPT_LEVEL=1 --build-arg CODEGEN_UNITS=256 --build-arg JOBS=2) ;;
    j1|j2|j4) args=(--build-arg JOBS=${s#j}) ;;
    cgu1j1) args=(--build-arg CODEGEN_UNITS=1 --build-arg JOBS=1) ;;
    *) echo "unknown setting $s" >&2; exit 2 ;;
  esac
  # BUILD_ONLY=1: engine-service build cost only (no selfplay, no games, no decision check).
  [ -z "${BUILD_ONLY:-}" ] || args+=(--build-arg BINS=engine-service)
  dir="$out/build-$s"; mkdir -p "$dir/games"
  start=$(date +%s%N)
  docker build --no-cache --progress=plain -f "$here/build-memory.Dockerfile" "${args[@]}" --target report --output "type=local,dest=$dir" "$repo" > "$dir/docker-build.log" 2>&1
  echo "docker_build_wall_ms $(( ($(date +%s%N) - start) / 1000000 ))" > "$dir/total.txt"
  [ -z "${BUILD_ONLY:-}" ] || { cat "$dir"/*.txt; continue; }
  # Engine speed with this setting: untimed games, as the self-play pairs, one at a time.
  for game in "${games[@]}"; do
    src=${game%%:*}; name=${game#*:}; start=$(date +%s%N)
    MSYS_NO_PATHCONV=1 docker run --rm -v "$dir/bin:/b:ro" -v "$src:/s:ro" -v "$dir/games:/o" b5-build-memory-runner \
      sh -c '/b/selfplay /s "/o/$0.jsonl" --only "$0" --trace 100000 && echo "runtime_memory_peak_bytes $(cat /sys/fs/cgroup/memory.peak 2>/dev/null || echo unavailable)" > "/o/$0.peak"' "$name" >> "$dir/games.log" 2>&1
    echo "game $name $(( ($(date +%s%N) - start) / 1000000 )) ms $(cat "$dir/games/$name.peak")" | tee -a "$dir/total.txt"
  done
  cat "$dir"/*.txt
done
[ -z "${BUILD_ONLY:-}" ] || exit 0
# Same decisions as the default setting: every game record but its timing fields.
python - "$out" "${settings[@]}" <<'PY'
import json, os, sys
out, settings = sys.argv[1], sys.argv[2:]
timing = {"wallMs", "msPerDecisionMean", "msPerDecisionP50", "msPerDecisionP95", "msPerDecisionMax", "phases"}
def games(s):
    d = os.path.join(out, f"build-{s}", "games")
    return {f: [{k: v for k, v in json.loads(l).items() if k not in timing} for l in open(os.path.join(d, f), encoding="utf-8")] for f in sorted(os.listdir(d)) if f.endswith(".jsonl")}
base = games("default") if os.path.isdir(os.path.join(out, "build-default", "games")) else None
for s in settings:
    print(s, "no default run to compare" if base is None else ("same decisions as default" if games(s) == base else "DIFFERENT decisions from default"))
PY
